// ERP Survey — Google Drive project documents edge function logic.
// Runs under the caller's Supabase JWT; uses strictly https://www.googleapis.com/auth/drive.file;
// keeps all Drive folders/files private and streams authorized downloads to ERP users;
// never exposes Google credentials or tokens to the browser.

import {
  MAX_DRIVE_UPLOAD_BYTES,
  MAX_DRIVE_DOWNLOAD_BYTES,
  DEFAULT_ROOT_FOLDER_NAME,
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
      form = await new Response(raw, {
        headers: { 'content-type': req.headers.get('content-type') },
      }).formData();
    } catch {
      throw Error('bad_request');
    }
    const action = String(form.get('action') || 'upload').trim();
    const ownerType = String(form.get('owner_type') || 'project').trim();
    const ownerId = String(form.get('owner_id') || form.get('project_id') || '').trim();
    const typeIdRaw = String(form.get('type_id') || '').trim();
    const note = String(form.get('note') || '').trim();
    const attachmentId = String(form.get('attachment_id') || crypto.randomUUID());
    if (!UUID_RE.test(attachmentId)) throw Error('bad_request');

    if (action !== 'upload' || ownerType !== 'project' || !UUID_RE.test(ownerId)) {
      throw Error('bad_request');
    }
    if (!UUID_RE.test(typeIdRaw)) throw Error('bad_request');
    if (note.length > 500) throw Error('bad_request');

    const file = form.get('file');
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      throw Error('bad_request');
    }
    if (file.size <= 0) throw Error('empty_file');
    if (file.size > MAX_DRIVE_UPLOAD_BYTES) throw Error('too_large');
    const fileName = sanitizeUploadFileName(form.get('file_name') || file.name || '');
    if (!fileName) throw Error('bad_filename');
    const mimeType =
      String(file.type || 'application/octet-stream')
        .trim()
        .slice(0, 160) || 'application/octet-stream';
    const bytes = new Uint8Array(await file.arrayBuffer());
    return {
      action: 'upload',
      ownerType,
      ownerId,
      projectId: ownerId,
      typeId: typeIdRaw || null,
      note,
      attachmentId,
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
    if (body.project_id && !UUID_RE.test(body.project_id)) throw Error('bad_request');
    return { action: 'status', ownerType: 'project', projectId: body.project_id };
  }
  if (!['list', 'ensure_folder', 'download', 'trash'].includes(action)) {
    throw Error('bad_request');
  }
  const ownerType = String(body?.owner_type || 'project').trim();
  const ownerId = String(body?.owner_id || body?.project_id || '').trim();
  if (ownerType !== 'project' || !UUID_RE.test(ownerId)) {
    throw Error('bad_request');
  }
  if (action === 'download' || action === 'trash') {
    const fileId = String(body?.file_id || '').trim();
    if (!UUID_RE.test(fileId)) throw Error('bad_request');
    return { action, ownerType, ownerId, projectId: ownerId, fileId };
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
  } catch {
    /* non-JSON error body */
  }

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

const FOLDER_FIELDS = 'id,name,mimeType,trashed,parents,appProperties,permissions(type)';

async function metadata(fetchImpl, token, id, signal, fields = FOLDER_FIELDS) {
  const result = await driveJson(fetchImpl, tokenUrl(id, fields), { token, signal });
  if (result.status === 404) return null;
  if (!result.ok || result.data?.id !== id) throw Error('drive_error');
  return result.data;
}
function tokenUrl(id, fields) {
  return DRIVE_FILES_URL + '/' + encodeURIComponent(id) + '?fields=' + encodeURIComponent(fields);
}
function checkFolder(item, parent, tags) {
  if (
    !item ||
    item.trashed ||
    item.mimeType !== FOLDER_MIME ||
    (parent && !item.parents?.includes(parent)) ||
    Object.entries(tags).some(([key, value]) => item.appProperties?.[key] !== value) ||
    item.permissions?.some((p) => p.type === 'anyone')
  )
    throw Error('folder_inaccessible');
}
async function mappedId(writer, key, signal) {
  const { data, error } = await writer
    .from('erp_drive_folders')
    .select('drive_id')
    .eq('folder_key', key)
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw Error('read_failed');
  return data?.drive_id || null;
}
// Choose an ID before creating a folder. A unique SQL key elects the same ID across workers;
// after a timeout the next request can finish creating the reserved ID.
async function managedFolder(ctx, key, name, parent, tags, configuredId = null) {
  const { writer, fetchImpl, token, signal } = ctx;
  let id = await mappedId(writer, key, signal);
  if (!id) {
    let candidate = configuredId;
    if (configuredId) {
      // A typo in a secret must not permanently reserve an inaccessible root.
      checkFolder(await metadata(fetchImpl, token, configuredId, signal), null, {});
    } else {
      const terms = ['trashed = false', "mimeType = '" + FOLDER_MIME + "'"];
      if (parent) terms.push("'" + parent + "' in parents");
      for (const [k, v] of Object.entries(tags))
        terms.push("appProperties has { key='" + k + "' and value='" + v + "' }");
      const url =
        DRIVE_FILES_URL + '?q=' + encodeURIComponent(terms.join(' and ')) + '&fields=files(id)&pageSize=2';
      const found = await driveJson(fetchImpl, url, { token, signal });
      if (!found.ok || !Array.isArray(found.data?.files) || found.data.files.length > 1)
        throw Error('folder_inaccessible');
      candidate = found.data.files[0]?.id;
      if (candidate) {
        checkFolder(await metadata(fetchImpl, token, candidate, signal), parent, tags);
      } else {
        const generated = await driveJson(fetchImpl, DRIVE_FILES_URL + '/generateIds?count=1&space=drive', {
          token,
          signal,
        });
        candidate = generated.data?.ids?.[0];
      }
    }
    if (!DRIVE_ID_RE.test(candidate || '')) throw Error('drive_error');
    const { error } = await writer
      .from('erp_drive_folders')
      .insert({ folder_key: key, drive_id: candidate })
      .abortSignal(signal);
    if (error && error.code !== '23505') throw Error('write_failed');
    id = await mappedId(writer, key, signal);
    if (!id) throw Error('write_failed');
  }
  if (configuredId && configuredId !== id) throw Error('root_inaccessible');
  let folder = await metadata(fetchImpl, token, id, signal);
  let created = false;
  if (!folder && !configuredId) {
    const response = await driveJson(fetchImpl, DRIVE_FILES_URL + '?fields=id', {
      method: 'POST',
      token,
      signal,
      body: {
        id,
        name,
        mimeType: FOLDER_MIME,
        ...(parent ? { parents: [parent] } : {}),
        appProperties: tags,
      },
    });
    if (!response.ok && response.status !== 409) throw Error('drive_error');
    created = response.ok;
    folder = await metadata(fetchImpl, token, id, signal);
  }
  checkFolder(folder, parent, configuredId ? {} : tags);
  if (parent && folder.name !== name) {
    const renamed = await driveJson(fetchImpl, tokenUrl(id, 'id'), {
      method: 'PATCH',
      token,
      signal,
      body: { name },
    });
    if (!renamed.ok) throw Error('drive_error');
  }
  return { id, created };
}
async function projectFolders(ctx, project, type = null) {
  const root = await managedFolder(
    ctx,
    'root',
    DEFAULT_ROOT_FOLDER_NAME,
    null,
    { erpRole: 'root' },
    ctx.config.rootFolderId,
  );
  const folder = await managedFolder(ctx, 'project:' + project.id, buildProjectFolderName(project), root.id, {
    erpProjectId: project.id,
  });
  const child = type
    ? await managedFolder(
        ctx,
        'type:' + project.id + ':' + type.id,
        buildTypeFolderName(type.name),
        folder.id,
        { erpProjectId: project.id, erpTypeId: type.id },
      )
    : null;
  return { folder, child, url: 'https://drive.google.com/drive/folders/' + folder.id };
}
async function checkedAttachment(ctx, file, project) {
  const { writer, fetchImpl, token, signal, config } = ctx;
  const [root, projectId, typeId] = await Promise.all(
    ['root', 'project:' + project.id, 'type:' + project.id + ':' + file.type_id].map((key) =>
      mappedId(writer, key, signal),
    ),
  );
  if (
    !root ||
    !projectId ||
    !typeId ||
    typeId !== file.drive_folder_id ||
    (config.rootFolderId && root !== config.rootFolderId)
  )
    throw Error('not_allowed');
  const [rootMeta, projectMeta, typeMeta, item] = await Promise.all(
    [root, projectId, typeId, file.drive_file_id].map((id) =>
      metadata(fetchImpl, token, id, signal, FOLDER_FIELDS + ',size'),
    ),
  );
  checkFolder(rootMeta, null, config.rootFolderId ? {} : { erpRole: 'root' });
  checkFolder(projectMeta, root, { erpProjectId: project.id });
  checkFolder(typeMeta, projectId, { erpProjectId: project.id, erpTypeId: file.type_id });
  if (!item) throw Error('not_found');
  if (item.permissions?.some((p) => p.type === 'anyone')) throw Error('not_allowed');
  if (
    item.mimeType === FOLDER_MIME ||
    !item.parents?.includes(typeId) ||
    item.appProperties?.erpProjectId !== project.id ||
    item.appProperties?.erpTypeId !== file.type_id
  )
    throw Error('not_allowed');
  return item;
}
async function readProjectRow(db, projectId, signal) {
  const { data, error } = await db
    .from('erp_projects')
    .select('id,code,name,drive_folder_id,drive_folder_url')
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

async function uploadResumable({
  fetchImpl,
  token,
  parentFolderId,
  project,
  typeId,
  caller,
  fileName,
  mimeType,
  bytes,
  signal,
}) {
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
  } catch {
    /* ignore */
  }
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
      try {
        await reader.cancel(reason);
      } catch {
        /* ignore */
      }
    },
  });
}

export function handler({
  client,
  writeClient,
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
          .select('id,name,active,role,menu_groups,menu_hidden')
          .eq('auth_user_id', identity.user.id)
          .abortSignal(controller.signal)
          .maybeSingle();
        if (userErr) throw Error('read_failed');

        const parsed = await parseRequest(req);
        if (!canAccessDomain(erpUser, parsed.ownerType)) throw Error('not_allowed');

        if (!gate(identity.user.id)) throw Error('rate_limit');

        if (parsed.action === 'ensure_folder' || parsed.action === 'upload') {
          if (!ROLES_WRITE.has(erpUser.role)) throw Error('not_allowed');
        } else if (parsed.action === 'trash') {
          if (!ROLES_TRASH.has(erpUser.role)) throw Error('not_allowed');
        }

        const config = parseDriveConfig(env);
        if (parsed.action === 'status') {
          if (!config.configured || !parsed.projectId)
            return response({ ok: true, connected: config.configured });
          await readProjectRow(db, parsed.projectId, controller.signal);
          const id = await mappedId(
            writeClient(controller.signal),
            'project:' + parsed.projectId,
            controller.signal,
          );
          return response({
            ok: true,
            connected: true,
            folder_url: id ? 'https://drive.google.com/drive/folders/' + id : null,
          });
        }

        if (!config.configured && parsed.action !== 'list') throw Error('no_drive');
        const project = await readProjectRow(db, parsed.projectId, controller.signal);
        const writer = writeClient(controller.signal);
        if (parsed.action === 'list') {
          const folderId = await mappedId(writer, 'project:' + project.id, controller.signal);
          const files = [];
          for (let offset = 0; ; offset += 200) {
            const { data, error } = await db
              .from('erp_files')
              .select('*')
              .eq('owner_type', 'project')
              .eq('owner_id', project.id)
              .is('deleted_at', null)
              .order('created_at', { ascending: false })
              .order('id')
              .range(offset, offset + 199)
              .abortSignal(controller.signal);
            if (error) throw Error('read_failed');
            files.push(...data);
            if (data.length < 200) break;
          }
          return response({
            ok: true,
            connected: config.configured,
            has_folder: Boolean(folderId),
            folder_id: folderId,
            folder_url: folderId
              ? 'https://drive.google.com/drive/folders/' + folderId
              : project.drive_folder_url,
            files,
          });
        }
        const token = await tokenProvider(config, controller.signal);
        const ctx = { writer, fetchImpl, token, signal: controller.signal, config };
        if (parsed.action === 'ensure_folder') {
          const { folder, url } = await projectFolders(ctx, project);
          return response({
            ok: true,
            connected: true,
            has_folder: true,
            created: folder.created,
            folder_id: folder.id,
            folder_url: url,
          });
        }
        if (parsed.action === 'upload') {
          const docType = await readDocTypeRow(db, parsed.typeId, 'project', controller.signal);
          if (!docType.active) throw Error('type_inactive');
          const matchesRequest = (row) =>
            row &&
            !row.deleted_at &&
            row.owner_type === 'project' &&
            row.owner_id === project.id &&
            row.type_id === docType.id &&
            row.uploaded_by === erpUser.id &&
            row.name === parsed.fileName &&
            Number(row.size_bytes) === parsed.bytes.byteLength &&
            row.note === parsed.note;
          const prior = await db
            .from('erp_files')
            .select('*')
            .eq('id', parsed.attachmentId)
            .abortSignal(controller.signal)
            .maybeSingle();
          if (prior.error) throw Error('read_failed');
          if (prior.data) {
            if (!matchesRequest(prior.data)) throw Error('bad_request');
            return response({ ok: true, connected: true, file: prior.data });
          }
          const { folder, child, url } = await projectFolders(ctx, project, docType);
          const projectFolderId = folder.id,
            targetFolderId = child.id,
            projectFolderUrl = url;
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

          const { data: savedRow, error: insErr } = await writer
            .from('erp_files')
            .insert({
              id: parsed.attachmentId,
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
            // A transport error can arrive after a committed insert. Verify by the request's
            // stable UUID before trashing any bytes, using a fresh bounded cleanup request.
            const retrySignal = AbortSignal.timeout(6000);
            const check = await writer
              .from('erp_files')
              .select('*')
              .eq('id', parsed.attachmentId)
              .abortSignal(retrySignal)
              .maybeSingle();
            if (!check.error && check.data?.drive_file_id === uploaded.id) {
              return response({
                ok: true,
                connected: true,
                folder_id: projectFolderId,
                folder_url: projectFolderUrl,
                type_folder_id: targetFolderId,
                file: check.data,
              });
            }
            if (!check.error)
              await driveJson(fetchImpl, tokenUrl(uploaded.id, 'id'), {
                method: 'PATCH',
                token,
                body: { trashed: true },
                signal: retrySignal,
              });
            if (!check.error && matchesRequest(check.data))
              return response({ ok: true, connected: true, file: check.data });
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
          const fileRow = await readFileRow(db, parsed.fileId, 'project', project.id, controller.signal);
          const item = await checkedAttachment(ctx, fileRow, project);
          if (item.trashed) throw Error('not_found');
          const driveFileId = fileRow.drive_file_id,
            displayFileName = fileRow.name,
            storedMime = fileRow.mime_type;
          const metaSize = Number(item.size ?? fileRow.size_bytes);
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

          const finalName = sanitizeUploadFileName(displayFileName || item.name || 'document') || 'document';
          const safeMime = String(storedMime || item.mimeType || 'application/octet-stream').replace(
            /[\r\n]+/g,
            '',
          );
          const dlHeaders = {
            ...CORS,
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': buildContentDisposition(finalName),
            'X-ERP-File-Mime': safeMime,
            'X-ERP-File-Name': encodeURIComponent(finalName),
            'X-Content-Type-Options': 'nosniff',
          };
          const upstreamLen = mediaRes.headers.get('content-length');
          if (Number(upstreamLen) > MAX_DRIVE_DOWNLOAD_BYTES) {
            await mediaRes.body.cancel();
            throw Error('download_too_large');
          }
          if (upstreamLen && /^\d+$/.test(upstreamLen)) {
            dlHeaders['Content-Length'] = upstreamLen;
          }

          streamingResponse = true;
          const boundedStream = createBoundedDownloadStream(
            mediaRes.body,
            MAX_DRIVE_DOWNLOAD_BYTES,
            cleanupTimer,
          );
          return new Response(boundedStream, { status: 200, headers: dlHeaders });
        }

        if (parsed.action === 'trash') {
          const fileRow = await readFileRow(db, parsed.fileId, 'project', project.id, controller.signal);
          const item = await checkedAttachment(ctx, fileRow, project);
          const driveFileId = fileRow.drive_file_id;
          if (!item.trashed) {
            const trashRes = await driveJson(
              fetchImpl,
              `${DRIVE_FILES_URL}/${encodeURIComponent(driveFileId)}?fields=id,trashed`,
              { method: 'PATCH', token, body: { trashed: true }, signal: controller.signal },
            );
            if (!trashRes.ok) throw Error('drive_error');
          }

          {
            const { data: updated, error: updErr } = await writer
              .from('erp_files')
              .update({ deleted_at: new Date().toISOString(), deleted_by: erpUser.id })
              .eq('id', fileRow.id)
              .abortSignal(controller.signal)
              .select('id')
              .maybeSingle();
            if (updErr) throw Error('write_failed');
            if (!updated) throw Error('not_allowed');
          }

          return response({
            ok: true,
            id: fileRow ? fileRow.id : driveFileId,
            drive_file_id: driveFileId,
            trashed: true,
          });
        }

        throw Error('bad_request');
      };

      const deadline = new Promise((_, reject) => {
        if (controller.signal.aborted) reject(Error('timeout'));
        else controller.signal.addEventListener('abort', () => reject(Error('timeout')), { once: true });
      });
      return await Promise.race([go(), deadline]);
    } catch (e) {
      const code = controller.signal.aborted ? 'timeout' : KNOWN.has(e?.message) ? e.message : 'drive_error';
      return response({ ok: false, code }, STATUS[code] || 502);
    } finally {
      if (!streamingResponse) cleanupTimer();
    }
  };
}
