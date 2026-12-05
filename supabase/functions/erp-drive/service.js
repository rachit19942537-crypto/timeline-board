// ERP Survey — Google Drive project documents edge function logic.
// Runs under the caller's Supabase JWT; uses strictly https://www.googleapis.com/auth/drive.file;
// never exposes Google credentials or tokens to the browser.

import {
  MAX_DRIVE_UPLOAD_BYTES,
  DEFAULT_ROOT_FOLDER_NAME,
  DRIVE_ID_RE,
  extractDriveFolderId,
  buildProjectFolderName,
  sanitizeUploadFileName,
  safeDriveWebUrl,
} from '../../../erp/project-drive.js';

const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';

const MAX_JSON_BYTES = 32_000;
const MAX_MULTIPART_BYTES = MAX_DRIVE_UPLOAD_BYTES + 256 * 1024;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};

const STATUS = {
  bad_request: 400,
  empty_file: 400,
  bad_filename: 400,
  folder_inaccessible: 409,
  session_expired: 401,
  not_allowed: 403,
  not_found: 404,
  method: 405,
  too_large: 413,
  rate_limit: 429,
  no_drive: 503,
  misconfigured: 503,
  root_inaccessible: 502,
  drive_auth_failed: 502,
  drive_quota: 507,
  drive_error: 502,
  read_failed: 502,
  write_failed: 502,
  timeout: 504,
};

const KNOWN = new Set(Object.keys(STATUS));
const ROLES_READ = new Set(['admin', 'manager', 'staff', 'viewer']);
const ROLES_WRITE = new Set(['admin', 'manager', 'staff']);
const ROLES_TRASH = new Set(['admin', 'manager']);

const response = (data, status = 200) => Response.json(data, { status, headers: CORS });

const WINDOW_MS = 600_000;
export function rateGate(clock = Date.now, limit = 60) {
  const users = new Map();
  return (id) => {
    const now = clock();
    for (const [key, hits] of users) if (hits.at(-1) <= now - WINDOW_MS) users.delete(key);
    const hits = (users.get(id) || []).filter((n) => n > now - WINDOW_MS);
    if (hits.length >= limit || (!users.has(id) && users.size >= 5000)) return false;
    users.set(id, [...hits, now]);
    return true;
  };
}

/**
 * Read GOOGLE_DRIVE_CREDENTIALS and optional GOOGLE_DRIVE_ROOT_FOLDER_ID from function secrets.
 * Returns { configured: false } when GOOGLE_DRIVE_CREDENTIALS is not set yet (dormant state).
 * Throws Error('misconfigured') when set to invalid JSON or missing required OAuth fields.
 */
export function parseDriveConfig(env) {
  const rawCreds = String(env('GOOGLE_DRIVE_CREDENTIALS') ?? '').trim();
  if (!rawCreds) return { configured: false };

  let parsed;
  try {
    parsed = JSON.parse(rawCreds);
  } catch {
    throw Error('misconfigured');
  }
  const clientId = typeof parsed?.client_id === 'string' ? parsed.client_id.trim() : '';
  const clientSecret = typeof parsed?.client_secret === 'string' ? parsed.client_secret.trim() : '';
  const refreshToken = typeof parsed?.refresh_token === 'string' ? parsed.refresh_token.trim() : '';
  if (!clientId || !clientSecret || !refreshToken) {
    throw Error('misconfigured');
  }

  const rawRoot = String(env('GOOGLE_DRIVE_ROOT_FOLDER_ID') ?? '').trim();
  let rootFolderId = null;
  if (rawRoot) {
    rootFolderId = extractDriveFolderId(rawRoot);
    if (!rootFolderId) throw Error('misconfigured');
  }

  return {
    configured: true,
    clientId,
    clientSecret,
    refreshToken,
    rootFolderId,
  };
}

/** Short-lived OAuth access token cache scoped to one worker instance. Never exposed outside. */
export function createTokenProvider({ fetchImpl = fetch, clock = Date.now } = {}) {
  let cached = null; // { key, token, expiresAt }
  return async (config, signal) => {
    const cacheKey = `${config.clientId}:${config.refreshToken.slice(0, 12)}:${config.refreshToken.length}`;
    const now = clock();
    if (cached && cached.key === cacheKey && cached.expiresAt > now + 60_000) {
      return cached.token;
    }
    const body = new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
      grant_type: 'refresh_token',
    });
    const res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal,
    });
    if (!res.ok) {
      cached = null;
      if (res.status === 400 || res.status === 401) throw Error('drive_auth_failed');
      throw Error('drive_error');
    }
    let data;
    try {
      data = await res.json();
    } catch {
      throw Error('drive_error');
    }
    const accessToken = typeof data?.access_token === 'string' ? data.access_token.trim() : '';
    if (!accessToken) throw Error('drive_auth_failed');
    const ttlSec = Math.max(60, Math.min(3600, Number(data.expires_in) || 3300));
    cached = { key: cacheKey, token: accessToken, expiresAt: now + ttlSec * 1000 };
    return accessToken;
  };
}

async function readStreamBounded(stream, maxBytes) {
  const reader = stream?.getReader();
  if (!reader) throw Error('bad_request');
  const chunks = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw Error('too_large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function parseRequest(req) {
  const contentType = (req.headers.get('content-type') || '').toLowerCase();
  const contentLen = Number(req.headers.get('content-length') || 0);

  if (contentType.includes('multipart/form-data')) {
    if (contentLen > MAX_MULTIPART_BYTES) throw Error('too_large');
    const raw = await readStreamBounded(req.body, MAX_MULTIPART_BYTES);
    let form;
    try {
      form = await new Response(raw, { headers: { 'content-type': req.headers.get('content-type') } }).formData();
    } catch {
      throw Error('bad_request');
    }
    const action = String(form.get('action') || 'upload').trim();
    const projectId = String(form.get('project_id') || '').trim();
    if (action !== 'upload' || !UUID_RE.test(projectId)) throw Error('bad_request');
    const file = form.get('file');
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      throw Error('bad_request');
    }
    if (file.size <= 0) throw Error('empty_file');
    if (file.size > MAX_DRIVE_UPLOAD_BYTES) throw Error('too_large');
    const fileName = sanitizeUploadFileName(form.get('file_name') || file.name || '');
    if (!fileName) throw Error('bad_filename');
    const mimeType = String(file.type || 'application/octet-stream').trim() || 'application/octet-stream';
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { action: 'upload', projectId, fileName, mimeType, bytes };
  }

  if (contentLen > MAX_JSON_BYTES) throw Error('too_large');
  const raw = await readStreamBounded(req.body, MAX_JSON_BYTES);
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw Error('bad_request');
  }
  const action = String(body?.action || '').trim();
  if (action === 'status') {
    return { action: 'status' };
  }
  if (!['list', 'ensure_folder', 'trash'].includes(action)) {
    throw Error('bad_request');
  }
  const projectId = String(body?.project_id || '').trim();
  if (!UUID_RE.test(projectId)) throw Error('bad_request');
  if (action === 'trash') {
    const fileId = String(body?.file_id || '').trim();
    if (!DRIVE_ID_RE.test(fileId)) throw Error('bad_request');
    return { action: 'trash', projectId, fileId };
  }
  return { action, projectId };
}

function canAccessProjectsMenu(erpUser) {
  if (!erpUser?.active || !ROLES_READ.has(erpUser.role)) return false;
  if (erpUser.role === 'admin') return true;
  return !Array.isArray(erpUser.menu_groups) || erpUser.menu_groups.includes('projects');
}

async function driveJson(fetchImpl, url, { method = 'GET', token, body, headers = {}, signal }) {
  const res = await fetchImpl(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json; charset=UTF-8' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  let payload = null;
  try {
    payload = await res.json();
  } catch { /* non-JSON error body */ }

  if (!res.ok) {
    const reason = payload?.error?.errors?.[0]?.reason || '';
    if (res.status === 401) throw Error('drive_auth_failed');
    if (reason === 'storageQuotaExceeded' || reason === 'teamDriveFileLimitExceeded') {
      throw Error('drive_quota');
    }
    return { ok: false, status: res.status, reason, data: null };
  }
  return { ok: true, status: res.status, data: payload };
}

function mapDriveFile(f) {
  return {
    id: String(f.id || ''),
    name: String(f.name || ''),
    mime_type: String(f.mimeType || 'application/octet-stream'),
    size: f.size != null && Number.isFinite(Number(f.size)) ? Number(f.size) : null,
    uploaded_at: f.createdTime || f.modifiedTime || null,
    modified_at: f.modifiedTime || f.createdTime || null,
    uploader: String(f.appProperties?.erpUploadedBy || f.owners?.[0]?.displayName || '').trim(),
    url: safeDriveWebUrl(f.id, f.webViewLink, f.mimeType === FOLDER_MIME),
  };
}

async function getActiveFolder(fetchImpl, token, folderId, signal) {
  if (!folderId || !DRIVE_ID_RE.test(folderId)) return null;
  const u = `${DRIVE_FILES_URL}/${encodeURIComponent(folderId)}?fields=id,name,mimeType,trashed,webViewLink`;
  const res = await driveJson(fetchImpl, u, { token, signal });
  if (!res.ok || !res.data) return null;
  if (res.data.trashed || res.data.mimeType !== FOLDER_MIME) return null;
  return res.data;
}

async function resolveRootFolderId(fetchImpl, token, config, signal) {
  if (config.rootFolderId) {
    const root = await getActiveFolder(fetchImpl, token, config.rootFolderId, signal);
    if (!root) throw Error('root_inaccessible');
    return root.id;
  }
  const q = `mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='erpRole' and value='root' }`;
  const searchUrl = `${DRIVE_FILES_URL}?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`;
  const found = await driveJson(fetchImpl, searchUrl, { token, signal });
  if (!found.ok) throw Error('drive_error');
  if (Array.isArray(found.data?.files) && found.data.files.length > 0 && DRIVE_ID_RE.test(found.data.files[0].id)) {
    return found.data.files[0].id;
  }
  const created = await driveJson(fetchImpl, `${DRIVE_FILES_URL}?fields=id,name,webViewLink`, {
    method: 'POST',
    token,
    body: {
      name: DEFAULT_ROOT_FOLDER_NAME,
      mimeType: FOLDER_MIME,
      appProperties: { erpRole: 'root' },
    },
    signal,
  });
  if (!created.ok || !DRIVE_ID_RE.test(created.data?.id || '')) throw Error('drive_error');
  return created.data.id;
}

async function readProjectRow(db, projectId, signal) {
  const { data, error } = await db
    .from('erp_projects')
    .select('*')
    .eq('id', projectId)
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw Error('read_failed');
  if (!data) throw Error('not_found');
  return data;
}

async function saveProjectDriveColumns(db, projectId, folderId, folderUrl, signal) {
  const { data, error } = await db
    .from('erp_projects')
    .update({ drive_folder_id: folderId, drive_folder_url: folderUrl })
    .eq('id', projectId)
    .abortSignal(signal)
    .select('id')
    .maybeSingle();
  if (error) throw Error('write_failed');
  if (!data) throw Error('not_allowed');
}

async function ensureProjectFolder({ db, fetchImpl, token, config, project, signal }) {
  const existingId = project.drive_folder_id && DRIVE_ID_RE.test(project.drive_folder_id)
    ? project.drive_folder_id
    : extractDriveFolderId(project.drive_folder_url);

  if (existingId) {
    const folder = await getActiveFolder(fetchImpl, token, existingId, signal);
    if (folder) {
      const folderUrl = `https://drive.google.com/drive/folders/${folder.id}`;
      if (project.drive_folder_id !== folder.id || project.drive_folder_url !== folderUrl) {
        await saveProjectDriveColumns(db, project.id, folder.id, folderUrl, signal);
      }
      return { folderId: folder.id, folderUrl, folderName: folder.name, created: false };
    }
  }

  const rootId = await resolveRootFolderId(fetchImpl, token, config, signal);

  // Idempotency check: reuse a project folder already created under rootId for this project UUID.
  const q = `mimeType = '${FOLDER_MIME}' and trashed = false and '${rootId}' in parents and appProperties has { key='erpProjectId' and value='${project.id}' }`;
  const found = await driveJson(fetchImpl, `${DRIVE_FILES_URL}?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&pageSize=1`, {
    token,
    signal,
  });
  if (!found.ok) throw Error('drive_error');

  let folder = Array.isArray(found.data?.files) && found.data.files[0] ? found.data.files[0] : null;
  let created = false;
  if (!folder || !DRIVE_ID_RE.test(folder.id || '')) {
    const folderName = buildProjectFolderName(project);
    const createRes = await driveJson(fetchImpl, `${DRIVE_FILES_URL}?fields=id,name,webViewLink`, {
      method: 'POST',
      token,
      body: {
        name: folderName,
        mimeType: FOLDER_MIME,
        parents: [rootId],
        appProperties: {
          erpProjectId: String(project.id),
          erpProjectCode: String(project.code || '').slice(0, 40),
        },
      },
      signal,
    });
    if (!createRes.ok || !DRIVE_ID_RE.test(createRes.data?.id || '')) throw Error('drive_error');
    folder = createRes.data;
    created = true;
  }

  const folderUrl = `https://drive.google.com/drive/folders/${folder.id}`;
  await saveProjectDriveColumns(db, project.id, folder.id, folderUrl, signal);
  return { folderId: folder.id, folderUrl, folderName: folder.name, created };
}

async function uploadResumable({ fetchImpl, token, folderId, project, caller, fileName, mimeType, bytes, signal }) {
  const initRes = await fetchImpl(
    `${DRIVE_UPLOAD_URL}?uploadType=resumable&fields=id,name,mimeType,size,createdTime,modifiedTime,webViewLink,owners(displayName),appProperties`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(bytes.byteLength),
      },
      body: JSON.stringify({
        name: fileName,
        parents: [folderId],
        appProperties: {
          erpProjectId: String(project.id),
          erpUploadedBy: String(caller.name || '').slice(0, 80),
          erpUploaderId: String(caller.id || ''),
        },
      }),
      signal,
    },
  );
  if (!initRes.ok) {
    if (initRes.status === 401) throw Error('drive_auth_failed');
    throw Error('drive_error');
  }
  const uploadUrl = initRes.headers.get('location') || '';
  let parsedUploadUrl;
  try {
    parsedUploadUrl = new URL(uploadUrl);
  } catch {
    throw Error('drive_error');
  }
  if (parsedUploadUrl.protocol !== 'https:' || !parsedUploadUrl.hostname.endsWith('.googleapis.com')) {
    throw Error('drive_error');
  }

  const putRes = await fetchImpl(parsedUploadUrl.toString(), {
    method: 'PUT',
    headers: {
      'Content-Type': mimeType,
      'Content-Length': String(bytes.byteLength),
    },
    body: bytes,
    signal,
  });
  let payload = null;
  try {
    payload = await putRes.json();
  } catch { /* ignore */ }
  if (!putRes.ok) {
    const reason = payload?.error?.errors?.[0]?.reason || '';
    if (putRes.status === 401) throw Error('drive_auth_failed');
    if (reason === 'storageQuotaExceeded' || reason === 'teamDriveFileLimitExceeded') {
      throw Error('drive_quota');
    }
    throw Error('drive_error');
  }
  if (!payload?.id) throw Error('drive_error');
  return mapDriveFile(payload);
}

export function handler({
  client,
  env,
  fetchImpl = fetch,
  gate = rateGate(),
  tokenProvider = createTokenProvider({ fetchImpl }),
  timeout = 45_000,
}) {
  return async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method !== 'POST') return response({ ok: false, code: 'method' }, 405);

    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, timeout);
    req.signal.addEventListener('abort', abort, { once: true });
    if (req.signal.aborted) abort();

    try {
      const go = async () => {
        const auth = req.headers.get('authorization');
        if (!/^Bearer [^\s,]+$/i.test(auth || '')) throw Error('session_expired');

        const db = client(auth, controller.signal);
        const { data: identity, error: authError } = await db.auth.getUser(auth.slice(7));
        if (authError || !identity?.user?.id) throw Error('session_expired');

        const { data: erpUser, error: userErr } = await db
          .from('erp_users')
          .select('id,name,role,active,menu_groups')
          .eq('auth_user_id', identity.user.id)
          .abortSignal(controller.signal)
          .maybeSingle();
        if (userErr) throw Error('read_failed');
        if (!canAccessProjectsMenu(erpUser)) throw Error('not_allowed');

        if (!gate(identity.user.id)) throw Error('rate_limit');

        const parsed = await parseRequest(req);
        if (parsed.action === 'ensure_folder' || parsed.action === 'upload') {
          if (!ROLES_WRITE.has(erpUser.role)) throw Error('not_allowed');
        } else if (parsed.action === 'trash') {
          if (!ROLES_TRASH.has(erpUser.role)) throw Error('not_allowed');
        }

        const config = parseDriveConfig(env);
        if (!config.configured) {
          if (parsed.action === 'status') {
            return response({ ok: true, connected: false });
          }
          if (parsed.action === 'list') {
            const project = await readProjectRow(db, parsed.projectId, controller.signal);
            return response({
              ok: true,
              connected: false,
              has_folder: false,
              folder_url: project.drive_folder_url || null,
              files: [],
            });
          }
          throw Error('no_drive');
        }

        if (parsed.action === 'status') {
          return response({ ok: true, connected: true });
        }

        const project = await readProjectRow(db, parsed.projectId, controller.signal);
        const token = await tokenProvider(config, controller.signal);

        if (parsed.action === 'ensure_folder') {
          const ensured = await ensureProjectFolder({
            db,
            fetchImpl,
            token,
            config,
            project,
            signal: controller.signal,
          });
          return response({
            ok: true,
            connected: true,
            has_folder: true,
            created: ensured.created,
            folder_id: ensured.folderId,
            folder_url: ensured.folderUrl,
            folder_name: ensured.folderName,
          });
        }

        if (parsed.action === 'list') {
          const candidateId = project.drive_folder_id && DRIVE_ID_RE.test(project.drive_folder_id)
            ? project.drive_folder_id
            : extractDriveFolderId(project.drive_folder_url);
          if (!candidateId) {
            return response({
              ok: true,
              connected: true,
              has_folder: false,
              external_link_only: false,
              folder_url: null,
              files: [],
            });
          }
          const folder = await getActiveFolder(fetchImpl, token, candidateId, controller.signal);
          if (!folder) {
            return response({
              ok: true,
              connected: true,
              has_folder: false,
              external_link_only: Boolean(project.drive_folder_url),
              folder_url: project.drive_folder_url || null,
              files: [],
            });
          }
          const q = `'${folder.id}' in parents and trashed = false and mimeType != '${FOLDER_MIME}'`;
          const fields = 'files(id,name,mimeType,size,createdTime,modifiedTime,webViewLink,owners(displayName),appProperties)';
          const listUrl = `${DRIVE_FILES_URL}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&orderBy=modifiedTime%20desc&pageSize=100`;
          const listRes = await driveJson(fetchImpl, listUrl, { token, signal: controller.signal });
          if (!listRes.ok) throw Error('drive_error');
          const files = Array.isArray(listRes.data?.files) ? listRes.data.files.map(mapDriveFile) : [];
          const folderUrl = `https://drive.google.com/drive/folders/${folder.id}`;
          return response({
            ok: true,
            connected: true,
            has_folder: true,
            external_link_only: false,
            folder_id: folder.id,
            folder_url: folderUrl,
            folder_name: folder.name,
            files,
          });
        }

        if (parsed.action === 'upload') {
          // If the project has an external manual link that drive.file cannot see, do not silently overwrite
          // their manual link unless there is no manual link or it is already the managed folder.
          let targetFolderId = null;
          let targetFolderUrl = null;
          if (project.drive_folder_id && DRIVE_ID_RE.test(project.drive_folder_id)) {
            const active = await getActiveFolder(fetchImpl, token, project.drive_folder_id, controller.signal);
            if (active) {
              targetFolderId = active.id;
              targetFolderUrl = `https://drive.google.com/drive/folders/${active.id}`;
            }
          }
          if (!targetFolderId && project.drive_folder_url) {
            const fromUrl = extractDriveFolderId(project.drive_folder_url);
            const active = fromUrl ? await getActiveFolder(fetchImpl, token, fromUrl, controller.signal) : null;
            if (active) {
              targetFolderId = active.id;
              targetFolderUrl = `https://drive.google.com/drive/folders/${active.id}`;
            } else {
              throw Error('folder_inaccessible');
            }
          }
          if (!targetFolderId) {
            const ensured = await ensureProjectFolder({
              db,
              fetchImpl,
              token,
              config,
              project,
              signal: controller.signal,
            });
            targetFolderId = ensured.folderId;
            targetFolderUrl = ensured.folderUrl;
          }

          const uploaded = await uploadResumable({
            fetchImpl,
            token,
            folderId: targetFolderId,
            project,
            caller: erpUser,
            fileName: parsed.fileName,
            mimeType: parsed.mimeType,
            bytes: parsed.bytes,
            signal: controller.signal,
          });
          return response({
            ok: true,
            connected: true,
            folder_id: targetFolderId,
            folder_url: targetFolderUrl,
            file: uploaded,
          });
        }

        if (parsed.action === 'trash') {
          const folderId = project.drive_folder_id && DRIVE_ID_RE.test(project.drive_folder_id)
            ? project.drive_folder_id
            : extractDriveFolderId(project.drive_folder_url);
          if (!folderId) throw Error('not_found');

          // Verify the target file exists, is not a folder, and actually lives inside this project's folder.
          const metaUrl = `${DRIVE_FILES_URL}/${encodeURIComponent(parsed.fileId)}?fields=id,name,mimeType,parents,trashed`;
          const metaRes = await driveJson(fetchImpl, metaUrl, { token, signal: controller.signal });
          if (!metaRes.ok || !metaRes.data) throw Error('not_found');
          if (metaRes.data.mimeType === FOLDER_MIME) throw Error('not_allowed');
          if (!Array.isArray(metaRes.data.parents) || !metaRes.data.parents.includes(folderId)) {
            throw Error('not_allowed');
          }
          if (!metaRes.data.trashed) {
            const trashRes = await driveJson(
              fetchImpl,
              `${DRIVE_FILES_URL}/${encodeURIComponent(parsed.fileId)}?fields=id,trashed`,
              { method: 'PATCH', token, body: { trashed: true }, signal: controller.signal },
            );
            if (!trashRes.ok) throw Error('drive_error');
          }
          return response({ ok: true, id: parsed.fileId, trashed: true });
        }

        throw Error('bad_request');
      };

      const deadline = new Promise((_, reject) => {
        if (controller.signal.aborted) reject(Error('timeout'));
        else controller.signal.addEventListener('abort', () => reject(Error('timeout')), { once: true });
      });
      return await Promise.race([go(), deadline]);
    } catch (e) {
      const code = controller.signal.aborted
        ? 'timeout'
        : KNOWN.has(e?.message)
          ? e.message
          : 'drive_error';
      return response({ ok: false, code }, STATUS[code] || 502);
    } finally {
      clearTimeout(timer);
      req.signal.removeEventListener('abort', abort);
    }
  };
}
