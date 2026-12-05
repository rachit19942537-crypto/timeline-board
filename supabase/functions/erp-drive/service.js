// ERP Survey — Google Drive project documents edge function logic.
// Runs under the caller's Supabase JWT; uses strictly https://www.googleapis.com/auth/drive.file;
// keeps all Drive folders/files private and streams authorized downloads to ERP users;
// never exposes Google credentials or tokens to the browser.

import {
  MAX_DRIVE_UPLOAD_BYTES,
  MAX_DRIVE_DOWNLOAD_BYTES,
  DEFAULT_ROOT_FOLDER_NAME,
  ALLOWED_OWNER_TYPES,
  DRIVE_ID_RE,
  extractDriveFolderId,
  buildProjectFolderName,
  buildTypeFolderName,
  sanitizeUploadFileName,
  buildContentDisposition,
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
  'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length, X-ERP-File-Mime, X-ERP-File-Name',
  'Cache-Control': 'no-store',
};

const STATUS = {
  bad_request: 400,
  empty_file: 400,
  bad_filename: 400,
  type_inactive: 400,
  folder_inaccessible: 409,
  session_expired: 401,
  not_allowed: 403,
  not_found: 404,
  method: 405,
  too_large: 413,
  download_too_large: 413,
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

const OWNER_GROUP = {
  project: 'projects',
  bid: 'projects',
  quotation: 'quotation',
  po: 'purchase',
  guarantee: 'finance',
};

const OWNER_ROUTE = {
  project: 'projects/list',
  bid: 'bids/analysis',
  guarantee: 'finance/guarantees',
};

const response = (data, status = 200) => Response.json(data, { status, headers: CORS });

const WINDOW_MS = 600_000;
export function rateGate(clock = Date.now, limit = 80) {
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
  let cached = null;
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
    const ownerType = String(form.get('owner_type') || 'project').trim();
    const ownerId = String(form.get('owner_id') || form.get('project_id') || '').trim();
    const typeIdRaw = String(form.get('type_id') || '').trim();
    const note = String(form.get('note') || '').trim();
    const forceManaged = String(form.get('force_managed_folder') || '') === '1';

    if (action !== 'upload' || !ALLOWED_OWNER_TYPES.includes(ownerType) || !UUID_RE.test(ownerId)) {
      throw Error('bad_request');
    }
    if (typeIdRaw && !UUID_RE.test(typeIdRaw)) throw Error('bad_request');
    if (note.length > 500) throw Error('bad_request');

    const file = form.get('file');
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      throw Error('bad_request');
    }
    if (file.size <= 0) throw Error('empty_file');
    if (file.size > MAX_DRIVE_UPLOAD_BYTES) throw Error('too_large');
    const fileName = sanitizeUploadFileName(form.get('file_name') || file.name || '');
    if (!fileName) throw Error('bad_filename');
    const mimeType = String(file.type || 'application/octet-stream').trim().slice(0, 160) || 'application/octet-stream';
    const bytes = new Uint8Array(await file.arrayBuffer());
    return {
      action: 'upload',
      ownerType,
      ownerId,
      projectId: ownerId,
      typeId: typeIdRaw || null,
      note,
      forceManaged,
      fileName,
      mimeType,
      bytes,
    };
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
    return { action: 'status', ownerType: 'project' };
  }
  if (!['list', 'ensure_folder', 'download', 'trash'].includes(action)) {
    throw Error('bad_request');
  }
  const ownerType = String(body?.owner_type || 'project').trim();
  const ownerId = String(body?.owner_id || body?.project_id || '').trim();
  if (!ALLOWED_OWNER_TYPES.includes(ownerType) || !UUID_RE.test(ownerId)) {
    throw Error('bad_request');
  }
  if (action === 'download' || action === 'trash') {
    const fileId = String(body?.file_id || '').trim();
    // Accept either erp_files.id (UUID) or legacy direct Drive file ID
    if (!UUID_RE.test(fileId) && !DRIVE_ID_RE.test(fileId)) throw Error('bad_request');
    return { action, ownerType, ownerId, projectId: ownerId, fileId, isDbUuid: UUID_RE.test(fileId) };
  }
  return { action, ownerType, ownerId, projectId: ownerId };
}

function canAccessDomain(erpUser, ownerType = 'project') {
  if (!erpUser?.active || !ROLES_READ.has(erpUser.role)) return false;
  if (erpUser.role === 'admin') return true;
  const group = OWNER_GROUP[ownerType];
  if (group && Array.isArray(erpUser.menu_groups) && !erpUser.menu_groups.includes(group)) {
    return false;
  }
  const route = OWNER_ROUTE[ownerType];
  if (route && Array.isArray(erpUser.menu_hidden) && erpUser.menu_hidden.includes(route)) {
    return false;
  }
  return true;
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
    size: f.size != null && Number.isFinite(Number(f.size)) ? Number(f.size) : 0,
    uploaded_at: f.createdTime || f.modifiedTime || null,
    modified_at: f.modifiedTime || f.createdTime || null,
    uploader: String(f.appProperties?.erpUploadedBy || f.owners?.[0]?.displayName || '').trim(),
    url: safeDriveWebUrl(f.id, f.webViewLink, f.mimeType === FOLDER_MIME),
  };
}

async function getActiveFolder(fetchImpl, token, folderId, signal) {
  if (!folderId || !DRIVE_ID_RE.test(folderId)) return null;
  const u = `${DRIVE_FILES_URL}/${encodeURIComponent(folderId)}?fields=id,name,mimeType,trashed,webViewLink,parents`;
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

async function readDocTypeRow(db, typeId, expectedScope, signal) {
  const { data, error } = await db
    .from('erp_doc_types')
    .select('*')
    .eq('id', typeId)
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw Error('read_failed');
  if (!data || data.scope !== expectedScope) throw Error('bad_request');
  return data;
}

async function readFileRow(db, fileId, ownerType, ownerId, signal) {
  const { data, error } = await db
    .from('erp_files')
    .select('*')
    .eq('id', fileId)
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw Error('read_failed');
  if (!data || data.deleted_at) throw Error('not_found');
  if (data.owner_type !== ownerType || data.owner_id !== ownerId) throw Error('not_allowed');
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

/**
 * Ensure the document-type subfolder exists on demand:
 *   root / <project code — project name> / <type name> /
 * Keyed by erpTypeId in appProperties so renaming a type in ERP settings renames the same Drive subfolder cleanly.
 */
async function ensureTypeSubfolder({ fetchImpl, token, projectFolderId, projectId, docType, signal }) {
  const desiredName = buildTypeFolderName(docType.name);
  const q = `mimeType = '${FOLDER_MIME}' and trashed = false and '${projectFolderId}' in parents and appProperties has { key='erpTypeId' and value='${docType.id}' }`;
  const found = await driveJson(
    fetchImpl,
    `${DRIVE_FILES_URL}?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&pageSize=1`,
    { token, signal },
  );
  if (!found.ok) throw Error('drive_error');

  const existing = Array.isArray(found.data?.files) && found.data.files[0] ? found.data.files[0] : null;
  if (existing && DRIVE_ID_RE.test(existing.id || '')) {
    if (existing.name !== desiredName) {
      // Keep Drive subfolder name in sync when admin renames a document type.
      await driveJson(fetchImpl, `${DRIVE_FILES_URL}/${encodeURIComponent(existing.id)}?fields=id,name`, {
        method: 'PATCH',
        token,
        body: { name: desiredName },
        signal,
      });
    }
    return existing.id;
  }

  const created = await driveJson(fetchImpl, `${DRIVE_FILES_URL}?fields=id,name,webViewLink`, {
    method: 'POST',
    token,
    body: {
      name: desiredName,
      mimeType: FOLDER_MIME,
      parents: [projectFolderId],
      appProperties: {
        erpProjectId: String(projectId),
        erpTypeId: String(docType.id),
      },
    },
    signal,
  });
  if (!created.ok || !DRIVE_ID_RE.test(created.data?.id || '')) throw Error('drive_error');
  return created.data.id;
}

/**
 * Verify that `driveFileId` is a non-folder file residing either directly inside `projectFolderId`
 * or inside a non-trashed type subfolder whose parent is `projectFolderId`.
 */
async function verifyDriveFileInProject({ fetchImpl, token, projectFolderId, driveFileId, signal }) {
  if (!projectFolderId || !DRIVE_ID_RE.test(projectFolderId) || !DRIVE_ID_RE.test(driveFileId)) {
    throw Error('not_allowed');
  }
  const metaUrl = `${DRIVE_FILES_URL}/${encodeURIComponent(driveFileId)}?fields=id,name,mimeType,size,parents,trashed`;
  const metaRes = await driveJson(fetchImpl, metaUrl, { token, signal });
  if (!metaRes.ok || !metaRes.data) {
    return { exists: false, meta: null };
  }
  const meta = metaRes.data;
  if (meta.mimeType === FOLDER_MIME) throw Error('not_allowed');

  const parents = Array.isArray(meta.parents) ? meta.parents : [];
  if (parents.includes(projectFolderId)) {
    return { exists: true, meta };
  }

  for (const parentId of parents) {
    if (!DRIVE_ID_RE.test(parentId)) continue;
    const parentFolder = await getActiveFolder(fetchImpl, token, parentId, signal);
    if (parentFolder && Array.isArray(parentFolder.parents) && parentFolder.parents.includes(projectFolderId)) {
      return { exists: true, meta };
    }
  }
  throw Error('not_allowed');
}

async function uploadResumable({ fetchImpl, token, parentFolderId, project, typeId, caller, fileName, mimeType, bytes, signal }) {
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
        parents: [parentFolderId],
        appProperties: {
          erpProjectId: String(project.id),
          ...(typeId ? { erpTypeId: String(typeId) } : {}),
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

function createBoundedDownloadStream(sourceStream, maxBytes, onDone) {
  let transferred = 0;
  const reader = sourceStream.getReader();
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          onDone?.();
          controller.close();
          return;
        }
        transferred += value.byteLength;
        if (transferred > maxBytes) {
          await reader.cancel();
          onDone?.();
          controller.error(new Error('download_too_large'));
          return;
        }
        controller.enqueue(value);
      } catch (err) {
        onDone?.();
        controller.error(err);
      }
    },
    async cancel(reason) {
      onDone?.();
      try { await reader.cancel(reason); } catch { /* ignore */ }
    },
  });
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

    let streamingResponse = false;
    const cleanupTimer = () => {
      clearTimeout(timer);
      req.signal.removeEventListener('abort', abort);
    };

    try {
      const go = async () => {
        const auth = req.headers.get('authorization');
        if (!/^Bearer [^\s,]+$/i.test(auth || '')) throw Error('session_expired');

        const db = client(auth, controller.signal);
        const { data: identity, error: authError } = await db.auth.getUser(auth.slice(7));
        if (authError || !identity?.user?.id) throw Error('session_expired');

        const { data: erpUser, error: userErr } = await db
          .from('erp_users')
          .select('*')
          .eq('auth_user_id', identity.user.id)
          .abortSignal(controller.signal)
          .maybeSingle();
        if (userErr) throw Error('read_failed');

        const parsed = await parseRequest(req);
        if (parsed.action === 'status') {
          if (!erpUser?.active || !ROLES_READ.has(erpUser.role)) throw Error('not_allowed');
        } else if (!canAccessDomain(erpUser, parsed.ownerType)) {
          throw Error('not_allowed');
        }

        if (!gate(identity.user.id)) throw Error('rate_limit');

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
          const folderUrl = `https://drive.google.com/drive/folders/${folder.id}`;
          return response({
            ok: true,
            connected: true,
            has_folder: true,
            external_link_only: false,
            folder_id: folder.id,
            folder_url: folderUrl,
            folder_name: folder.name,
            files: [],
          });
        }

        if (parsed.action === 'upload') {
          let docType = null;
          if (parsed.typeId) {
            docType = await readDocTypeRow(db, parsed.typeId, parsed.ownerType, controller.signal);
            if (docType.active === false) throw Error('type_inactive');
          }

          let projectFolderId = null;
          let projectFolderUrl = null;
          if (project.drive_folder_id && DRIVE_ID_RE.test(project.drive_folder_id)) {
            const active = await getActiveFolder(fetchImpl, token, project.drive_folder_id, controller.signal);
            if (active) {
              projectFolderId = active.id;
              projectFolderUrl = `https://drive.google.com/drive/folders/${active.id}`;
            }
          }
          if (!projectFolderId && project.drive_folder_url && !parsed.forceManaged) {
            const fromUrl = extractDriveFolderId(project.drive_folder_url);
            const active = fromUrl ? await getActiveFolder(fetchImpl, token, fromUrl, controller.signal) : null;
            if (active) {
              projectFolderId = active.id;
              projectFolderUrl = `https://drive.google.com/drive/folders/${active.id}`;
              await saveProjectDriveColumns(db, project.id, active.id, projectFolderUrl, controller.signal);
            } else {
              throw Error('folder_inaccessible');
            }
          }
          if (!projectFolderId) {
            const ensured = await ensureProjectFolder({
              db,
              fetchImpl,
              token,
              config,
              project: parsed.forceManaged ? { ...project, drive_folder_id: null, drive_folder_url: null } : project,
              signal: controller.signal,
            });
            projectFolderId = ensured.folderId;
            projectFolderUrl = ensured.folderUrl;
          }

          const targetFolderId = docType
            ? await ensureTypeSubfolder({
                fetchImpl,
                token,
                projectFolderId,
                projectId: project.id,
                docType,
                signal: controller.signal,
              })
            : projectFolderId;

          const uploaded = await uploadResumable({
            fetchImpl,
            token,
            parentFolderId: targetFolderId,
            project,
            typeId: docType?.id || null,
            caller: erpUser,
            fileName: parsed.fileName,
            mimeType: parsed.mimeType,
            bytes: parsed.bytes,
            signal: controller.signal,
          });

          if (!docType) {
            return response({
              ok: true,
              connected: true,
              folder_id: projectFolderId,
              folder_url: projectFolderUrl,
              file: uploaded,
            });
          }

          const { data: savedRow, error: insErr } = await db
            .from('erp_files')
            .insert({
              owner_type: parsed.ownerType,
              owner_id: project.id,
              type_id: docType.id,
              drive_file_id: uploaded.id,
              drive_folder_id: targetFolderId,
              drive_url: uploaded.url,
              name: parsed.fileName,
              size_bytes: parsed.bytes.byteLength,
              mime_type: parsed.mimeType,
              note: parsed.note,
              uploaded_by: erpUser.id,
              uploaded_by_name: String(erpUser.name || '').slice(0, 80),
            })
            .abortSignal(controller.signal)
            .select('*')
            .maybeSingle();

          if (insErr || !savedRow) {
            // Roll back orphan Drive file best-effort if database metadata save failed
            try {
              await driveJson(fetchImpl, `${DRIVE_FILES_URL}/${encodeURIComponent(uploaded.id)}?fields=id`, {
                method: 'PATCH',
                token,
                body: { trashed: true },
                signal: controller.signal,
              });
            } catch { /* ignore cleanup failure */ }
            throw Error('write_failed');
          }

          return response({
            ok: true,
            connected: true,
            folder_id: projectFolderId,
            folder_url: projectFolderUrl,
            type_folder_id: targetFolderId,
            file: savedRow,
          });
        }

        if (parsed.action === 'download') {
          const projectFolderId = project.drive_folder_id && DRIVE_ID_RE.test(project.drive_folder_id)
            ? project.drive_folder_id
            : extractDriveFolderId(project.drive_folder_url);
          if (!projectFolderId) throw Error('not_found');

          let driveFileId = parsed.fileId;
          let displayFileName = '';
          let storedMime = 'application/octet-stream';
          if (parsed.isDbUuid) {
            const fileRow = await readFileRow(db, parsed.fileId, parsed.ownerType, project.id, controller.signal);
            driveFileId = fileRow.drive_file_id;
            displayFileName = fileRow.name;
            storedMime = fileRow.mime_type || 'application/octet-stream';
          }

          const checked = await verifyDriveFileInProject({
            fetchImpl,
            token,
            projectFolderId,
            driveFileId,
            signal: controller.signal,
          });
          if (!checked.exists || checked.meta?.trashed) throw Error('not_found');

          const metaSize = Number(checked.meta.size || 0);
          if (Number.isFinite(metaSize) && metaSize > MAX_DRIVE_DOWNLOAD_BYTES) {
            throw Error('download_too_large');
          }

          const mediaUrl = `${DRIVE_FILES_URL}/${encodeURIComponent(driveFileId)}?alt=media`;
          const mediaRes = await fetchImpl(mediaUrl, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
          });
          if (!mediaRes.ok || !mediaRes.body) {
            if (mediaRes.status === 401) throw Error('drive_auth_failed');
            if (mediaRes.status === 404) throw Error('not_found');
            throw Error('drive_error');
          }

          const finalName = sanitizeUploadFileName(displayFileName || checked.meta.name || 'document') || 'document';
          const safeMime = String(storedMime || checked.meta.mimeType || 'application/octet-stream').replace(/[\r\n]+/g, '');
          const dlHeaders = {
            ...CORS,
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': buildContentDisposition(finalName),
            'X-ERP-File-Mime': safeMime,
            'X-ERP-File-Name': encodeURIComponent(finalName),
            'X-Content-Type-Options': 'nosniff',
          };
          const upstreamLen = mediaRes.headers.get('content-length');
          if (upstreamLen && Number(upstreamLen) <= MAX_DRIVE_DOWNLOAD_BYTES) {
            dlHeaders['Content-Length'] = upstreamLen;
          }

          streamingResponse = true;
          const boundedStream = createBoundedDownloadStream(mediaRes.body, MAX_DRIVE_DOWNLOAD_BYTES, cleanupTimer);
          return new Response(boundedStream, { status: 200, headers: dlHeaders });
        }

        if (parsed.action === 'trash') {
          const projectFolderId = project.drive_folder_id && DRIVE_ID_RE.test(project.drive_folder_id)
            ? project.drive_folder_id
            : extractDriveFolderId(project.drive_folder_url);
          if (!projectFolderId) throw Error('not_found');

          let fileRow = null;
          let driveFileId = parsed.fileId;
          if (parsed.isDbUuid) {
            fileRow = await readFileRow(db, parsed.fileId, parsed.ownerType, project.id, controller.signal);
            driveFileId = fileRow.drive_file_id;
          }

          const checked = await verifyDriveFileInProject({
            fetchImpl,
            token,
            projectFolderId,
            driveFileId,
            signal: controller.signal,
          });
          if (!fileRow && !checked.exists) throw Error('not_found');

          if (checked.exists && !checked.meta?.trashed) {
            const trashRes = await driveJson(
              fetchImpl,
              `${DRIVE_FILES_URL}/${encodeURIComponent(driveFileId)}?fields=id,trashed`,
              { method: 'PATCH', token, body: { trashed: true }, signal: controller.signal },
            );
            if (!trashRes.ok) throw Error('drive_error');
          }

          if (fileRow) {
            const { data: updated, error: updErr } = await db
              .from('erp_files')
              .update({ deleted_at: new Date().toISOString(), deleted_by: erpUser.id })
              .eq('id', fileRow.id)
              .abortSignal(controller.signal)
              .select('id')
              .maybeSingle();
            if (updErr) throw Error('write_failed');
            if (!updated) throw Error('not_allowed');
          }

          return response({ ok: true, id: fileRow ? fileRow.id : driveFileId, drive_file_id: driveFileId, trashed: true });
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
      if (!streamingResponse) cleanupTimer();
    }
  };
}
