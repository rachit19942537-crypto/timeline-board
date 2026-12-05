import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  MAX_DRIVE_UPLOAD_BYTES,
  MAX_DRIVE_DOWNLOAD_BYTES,
  DEFAULT_ROOT_FOLDER_NAME,
  DEFAULT_PROJECT_DOC_TYPES,
  parseDriveFolderUrl,
  validateDriveFolderUrl,
  extractDriveFolderId,
  buildProjectFolderName,
  buildTypeFolderName,
  buildContentDisposition,
  sanitizeUploadFileName,
  formatDriveBytes,
  safeDriveWebUrl,
  summarizeDocTypes,
} from './project-drive.js';
import {
  parseDriveConfig,
  createTokenProvider,
  rateGate,
  handler,
} from '../supabase/functions/erp-drive/service.js';

const SECRET_FIXTURE = {
  client_id: 'fixture-client-id.apps.googleusercontent.com',
  client_secret: 'fixture-super-secret-do-not-leak',
  refresh_token: '1//fixture-refresh-token-do-not-leak',
};
const ACCESS_TOKEN_FIXTURE = 'ya29.fixture-access-token-do-not-leak';

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const folderId = (tag) => `1FolderId_${tag}_AbCdEf12345`;
const fileId = (tag) => `1FileId_${tag}_XyZ987654321`;

const SEEDED_TYPES = DEFAULT_PROJECT_DOC_TYPES.map((t, idx) => ({
  ...t,
  id: uuid(200 + idx),
}));

function makeFakeSupabase({ user, getUser, projects = [], docTypes = SEEDED_TYPES, files = [] }) {
  const resolveUser = () => (typeof getUser === 'function' ? getUser() : user);
  const projectRows = new Map(projects.map((p) => [p.id, { ...p }]));
  const typeRows = new Map(docTypes.map((t) => [t.id, { ...t }]));
  const fileRows = new Map(files.map((f) => [f.id, { deleted_at: null, ...f }]));
  const folderRows = new Map();
  let fileSeq = 500;

  return {
    projectRows,
    typeRows,
    fileRows,
    writeClient: () => api(true),
    client: () => api(false),
  };
  function api(privileged) {
    return {
      auth: {
        getUser: async (jwt) => ({
          data: { user: jwt === 'valid-jwt' ? { id: 'auth-uid-1' } : null },
          error: jwt === 'valid-jwt' ? null : { message: 'invalid jwt' },
        }),
      },
      from(table) {
        let filterId = null;
        const filters = {};
        let bounds;
        let pendingUpdate = null;
        let pendingInsert = null;
        const q = {
          select() {
            return q;
          },
          update(patch) {
            pendingUpdate = patch;
            return q;
          },
          insert(row) {
            pendingInsert = row;
            return q;
          },
          order() {
            return q;
          },
          range(first, last) {
            bounds = [first, last];
            return q;
          },
          is(key, value) {
            filters[key] = value;
            return q;
          },
          eq(col, val) {
            filters[col] = val;
            if (['id', 'auth_user_id', 'folder_key'].includes(col)) filterId = val;
            return q;
          },
          abortSignal(sig) {
            sig?.throwIfAborted?.();
            return q;
          },
          then(resolve, reject) {
            if (table === 'erp_files' && bounds) {
              const rows = [...fileRows.values()].filter((row) =>
                Object.entries(filters).every(([k, v]) => row[k] === v),
              );
              return Promise.resolve({ data: rows.slice(bounds[0], bounds[1] + 1), error: null }).then(
                resolve,
                reject,
              );
            }
            return this.maybeSingle().then(resolve, reject);
          },
          async maybeSingle() {
            if (table === 'erp_drive_folders') {
              assert.ok(privileged);
              if (pendingInsert) {
                if (folderRows.has(pendingInsert.folder_key)) return { error: { code: '23505' } };
                folderRows.set(pendingInsert.folder_key, pendingInsert);
              }
              return { data: folderRows.get(filterId) || null, error: null };
            }
            if (table === 'erp_files' && (pendingInsert || pendingUpdate)) assert.ok(privileged);

            const activeUser = resolveUser();
            if (table === 'erp_users') {
              if (filterId !== 'auth-uid-1' || !activeUser) return { data: null, error: null };
              return { data: { ...activeUser, auth_user_id: 'auth-uid-1' }, error: null };
            }
            if (table === 'erp_projects') {
              const row = projectRows.get(filterId);
              if (!row) return { data: null, error: null };
              if (pendingUpdate) {
                if (!['admin', 'manager', 'staff'].includes(activeUser?.role))
                  return { data: null, error: null };
                const next = { ...row, ...pendingUpdate };
                projectRows.set(filterId, next);
                return { data: next, error: null };
              }
              return { data: { ...row }, error: null };
            }
            if (table === 'erp_doc_types') {
              const row = typeRows.get(filterId);
              return { data: row ? { ...row } : null, error: null };
            }
            if (table === 'erp_files') {
              if (pendingInsert) {
                if (!['admin', 'manager', 'staff'].includes(activeUser?.role))
                  return { data: null, error: null };
                const id = pendingInsert.id || uuid(++fileSeq);
                if (fileRows.has(id)) return { error: { code: '23505' } };
                const saved = {
                  id,
                  created_at: '2026-12-05T12:00:00.000Z',
                  updated_at: '2026-12-05T12:00:00.000Z',
                  deleted_at: null,
                  deleted_by: null,
                  ...pendingInsert,
                };
                fileRows.set(id, saved);
                return { data: { ...saved }, error: null };
              }
              const row = fileRows.get(filterId);
              if (!row) return { data: null, error: null };
              if (pendingUpdate) {
                if ('deleted_at' in pendingUpdate && !['admin', 'manager'].includes(activeUser?.role)) {
                  return { data: null, error: { code: '42501', message: 'not_allowed' } };
                }
                if (!['admin', 'manager', 'staff'].includes(activeUser?.role)) {
                  return { data: null, error: null };
                }
                const next = { ...row, ...pendingUpdate };
                fileRows.set(filterId, next);
                return { data: { ...next }, error: null };
              }
              return { data: { ...row }, error: null };
            }
            throw new Error(`unexpected table ${table}`);
          },
        };
        return q;
      },
    };
  }
}

function makeMockGoogleDrive({ initialItems = [], quotaExceeded = false, tokenInvalid = false } = {}) {
  const items = new Map();
  let seq = 1;
  let tokenCalls = 0;
  let permissionCalls = 0;
  const pendingUploads = new Map();

  for (const it of initialItems) {
    items.set(it.id, { trashed: false, ...it });
  }

  const fetchImpl = async (rawUrl, init = {}) => {
    const url = new URL(String(rawUrl));
    const method = (init.method || 'GET').toUpperCase();

    if (url.pathname.includes('/permissions')) {
      permissionCalls++;
      throw new Error('Drive files must never be made public via permissions API');
    }

    // 1. OAuth token exchange
    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token') {
      tokenCalls++;
      const params = new URLSearchParams(String(init.body || ''));
      if (
        tokenInvalid ||
        params.get('grant_type') !== 'refresh_token' ||
        params.get('client_id') !== SECRET_FIXTURE.client_id ||
        params.get('client_secret') !== SECRET_FIXTURE.client_secret ||
        params.get('refresh_token') !== SECRET_FIXTURE.refresh_token
      ) {
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      return Response.json({
        access_token: ACCESS_TOKEN_FIXTURE,
        expires_in: 3600,
        scope: 'https://www.googleapis.com/auth/drive.file',
        token_type: 'Bearer',
      });
    }

    // Check Bearer token on all Drive endpoints (except signed resumable PUT session URI)
    const isResumablePut = url.pathname === '/upload/drive/v3/files' && url.searchParams.has('upload_id');
    if (!isResumablePut) {
      const auth = init.headers?.Authorization || init.headers?.authorization || '';
      if (auth !== `Bearer ${ACCESS_TOKEN_FIXTURE}`) {
        return Response.json({ error: { message: 'Unauthorized' } }, { status: 401 });
      }
    }

    // 2. Resumable upload initiation & completion
    if (url.origin === 'https://www.googleapis.com' && url.pathname === '/upload/drive/v3/files') {
      if (method === 'POST' && url.searchParams.get('uploadType') === 'resumable') {
        const meta = JSON.parse(String(init.body || '{}'));
        const uploadId = `up_${seq++}`;
        pendingUploads.set(uploadId, {
          meta,
          mimeType: init.headers['X-Upload-Content-Type'] || 'application/octet-stream',
        });
        return new Response('', {
          status: 200,
          headers: {
            Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${uploadId}`,
          },
        });
      }
      if (method === 'PUT' && url.searchParams.has('upload_id')) {
        if (quotaExceeded) {
          return Response.json(
            {
              error: {
                errors: [{ reason: 'storageQuotaExceeded' }],
                message: 'Service Accounts do not have storage quota',
              },
            },
            { status: 403 },
          );
        }
        const pending = pendingUploads.get(url.searchParams.get('upload_id'));
        assert.ok(pending, 'missing resumable session');
        const bodyBytes =
          init.body instanceof Uint8Array
            ? init.body
            : new Uint8Array(await new Response(init.body).arrayBuffer());
        const id = fileId(`created_${seq++}`);
        const created = {
          id,
          name: pending.meta.name,
          mimeType: pending.mimeType,
          size: String(bodyBytes.byteLength),
          parents: pending.meta.parents || [],
          appProperties: pending.meta.appProperties || {},
          createdTime: '2026-12-05T11:30:00.000Z',
          modifiedTime: '2026-12-05T11:30:00.000Z',
          webViewLink: `https://drive.google.com/file/d/${id}/view`,
          owners: [{ displayName: 'Survey Engineer Docs' }],
          trashed: false,
          _bytes: bodyBytes,
        };
        items.set(id, created);
        return Response.json(created, { status: 200 });
      }
    }

    if (url.pathname === '/drive/v3/files/generateIds')
      return Response.json({ ids: [folderId('generated_' + seq++)] });
    // 3. Drive v3 files collection (search / create folder)
    if (url.origin === 'https://www.googleapis.com' && url.pathname === '/drive/v3/files') {
      if (method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        const id = body.id;
        if (items.has(id)) return Response.json({ error: 'exists' }, { status: 409 });
        const folder = {
          id,
          name: body.name,
          mimeType: body.mimeType,
          parents: body.parents || [],
          appProperties: body.appProperties || {},
          trashed: false,
          webViewLink: `https://drive.google.com/drive/folders/${id}`,
        };
        items.set(id, folder);
        return Response.json(folder, { status: 200 });
      }
      if (method === 'GET') {
        const q = url.searchParams.get('q') || '';
        let list = [...items.values()];
        if (q.includes('trashed = false')) list = list.filter((x) => !x.trashed);
        const parentMatch = /'([^']+)' in parents/.exec(q);
        if (parentMatch) list = list.filter((x) => (x.parents || []).includes(parentMatch[1]));
        if (q.includes("mimeType = 'application/vnd.google-apps.folder'")) {
          list = list.filter((x) => x.mimeType === 'application/vnd.google-apps.folder');
        }
        if (q.includes("mimeType != 'application/vnd.google-apps.folder'")) {
          list = list.filter((x) => x.mimeType !== 'application/vnd.google-apps.folder');
        }
        const roleMatch = /key='erpRole' and value='([^']+)'/.exec(q);
        if (roleMatch) list = list.filter((x) => x.appProperties?.erpRole === roleMatch[1]);
        const projMatch = /key='erpProjectId' and value='([^']+)'/.exec(q);
        if (projMatch) list = list.filter((x) => x.appProperties?.erpProjectId === projMatch[1]);
        const typeMatch = /key='erpTypeId' and value='([^']+)'/.exec(q);
        if (typeMatch) list = list.filter((x) => x.appProperties?.erpTypeId === typeMatch[1]);
        return Response.json({ files: list }, { status: 200 });
      }
    }

    // 4. Single Drive file / folder metadata, alt=media binary stream, & PATCH
    const itemMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (url.origin === 'https://www.googleapis.com' && itemMatch) {
      const id = decodeURIComponent(itemMatch[1]);
      const existing = items.get(id);
      if (!existing || existing.externalInaccessible) {
        return Response.json({ error: { message: 'File not found' } }, { status: 404 });
      }
      if (method === 'GET' && url.searchParams.get('alt') === 'media') {
        const rawBytes = existing._bytes || new Uint8Array(0);
        return new Response(rawBytes, {
          status: 200,
          headers: {
            'Content-Type': existing.mimeType || 'application/octet-stream',
            'Content-Length': String(rawBytes.byteLength),
          },
        });
      }
      if (method === 'GET') return Response.json(existing, { status: 200 });
      if (method === 'PATCH') {
        const patch = JSON.parse(String(init.body || '{}'));
        const updated = { ...existing, ...patch };
        items.set(id, updated);
        return Response.json(updated, { status: 200 });
      }
    }

    throw new Error(`Unhandled mock URL: ${method} ${url}`);
  };

  return {
    items,
    fetchImpl,
    getTokenCalls: () => tokenCalls,
    getPermissionCalls: () => permissionCalls,
  };
}

function assertNoLeakedSecrets(text) {
  assert.ok(!text.includes(SECRET_FIXTURE.client_secret), 'leaked client_secret');
  assert.ok(!text.includes(SECRET_FIXTURE.refresh_token), 'leaked refresh_token');
  assert.ok(!text.includes(ACCESS_TOKEN_FIXTURE), 'leaked access_token');
}

test('Google Drive folder URL validation accepts valid Drive folder URLs and rejects unsafe or non-folder URLs', () => {
  assert.deepEqual(parseDriveFolderUrl(''), { ok: true, empty: true, id: null, url: null, error: '' });
  assert.equal(validateDriveFolderUrl('   '), '');

  const id = '1aBcDeFgHiJkLmNoPqRsTuVwXyZ_09-A';
  for (const input of [
    `https://drive.google.com/drive/folders/${id}`,
    `https://drive.google.com/drive/folders/${id}/?usp=sharing`,
    `https://drive.google.com/drive/u/2/folders/${id}?usp=drive_link`,
    `https://drive.google.com/drive/mobile/folders/${id}`,
  ]) {
    const res = parseDriveFolderUrl(input);
    assert.equal(res.ok, true, input);
    assert.equal(res.id, id);
    assert.equal(res.url, `https://drive.google.com/drive/folders/${id}`);
  }

  const withRk = parseDriveFolderUrl(
    `https://drive.google.com/drive/folders/${id}?resourcekey=0-AbCdEf_12&usp=sharing`,
  );
  assert.equal(withRk.ok, true);
  assert.equal(withRk.url, `https://drive.google.com/drive/folders/${id}?resourcekey=0-AbCdEf_12`);

  for (const bad of [
    'not-a-url',
    `http://drive.google.com/drive/folders/${id}`,
    'javascript:alert(1)',
    `https://drive.google.com.evil.example/drive/folders/${id}`,
    `https://docs.google.com/spreadsheets/d/${id}/edit`,
    `https://drive.google.com/file/d/${id}/view?usp=sharing`,
    `https://drive.google.com/open?id=${id}`,
    'https://drive.google.com/drive/folders/short',
  ]) {
    assert.equal(parseDriveFolderUrl(bad).ok, false, `expected invalid: ${bad}`);
  }

  assert.equal(extractDriveFolderId(id), id);
  assert.equal(extractDriveFolderId(`https://drive.google.com/drive/u/0/folders/${id}?usp=sharing`), id);
});

test('Document types checklist, ordering, hidden-types-keep-files rule, and Thai Content-Disposition encoding', () => {
  assert.equal(DEFAULT_PROJECT_DOC_TYPES.length, 6);
  assert.deepEqual(
    DEFAULT_PROJECT_DOC_TYPES.map((t) => t.code),
    ['tor', 'catalogue', 'auth_letter', 'contract', 'delivery', 'other'],
  );

  const types = [
    { id: 't-cat', name: 'แค็ตตาล็อก', sort_order: 20, active: true },
    { id: 't-tor', name: 'เอกสาร TOR', sort_order: 10, active: true },
    { id: 't-hidden-empty', name: 'หมวดเก่าที่ว่าง', sort_order: 30, active: false },
    { id: 't-hidden-used', name: 'หมวดเก่าที่มีไฟล์', sort_order: 40, active: false },
  ];
  const files = [
    { id: 'f1', type_id: 't-tor', name: 'tor-v1.pdf', deleted_at: null },
    { id: 'f2', type_id: 't-tor', name: 'tor-old.pdf', deleted_at: '2026-12-05T10:00:00Z' },
    { id: 'f3', type_id: 't-hidden-used', name: 'legacy-cert.pdf', deleted_at: null },
  ];

  const summary = summarizeDocTypes(types, files);
  // Active types sorted by sort_order: เอกสาร TOR (10), แค็ตตาล็อก (20)
  assert.deepEqual(summary.checklist, [
    { id: 't-tor', name: 'เอกสาร TOR', count: 1, hasFiles: true },
    { id: 't-cat', name: 'แค็ตตาล็อก', count: 0, hasFiles: false },
  ]);
  assert.equal(summary.filledTypeCount, 1);
  assert.equal(summary.totalActiveTypes, 2);
  assert.equal(summary.totalFileCount, 2);

  // Empty hidden type is omitted, hidden type WITH live files stays visible!
  assert.deepEqual(
    summary.visibleTypes.map((t) => [t.id, t.files.length]),
    [
      ['t-tor', 1],
      ['t-cat', 0],
      ['t-hidden-used', 1],
    ],
  );

  assert.equal(buildTypeFolderName('ใบส่งมอบ/ตรวจรับ\nงาน'), 'ใบส่งมอบ-ตรวจรับ งาน');
  assert.equal(
    buildProjectFolderName({ code: 'PJ-2026-0008', name: 'สำรวจ/ติดตั้ง' }),
    'PJ-2026-0008 — สำรวจ ติดตั้ง',
  );
  assert.equal(
    sanitizeUploadFileName('C:\\fakepath\\หนังสือแต่งตั้งตัวแทน.pdf'),
    'หนังสือแต่งตั้งตัวแทน.pdf',
  );
  assert.equal(formatDriveBytes(1536), '1.5 KB');
  assert.equal(
    safeDriveWebUrl(folderId('x'), 'javascript:alert(1)', true),
    `https://drive.google.com/drive/folders/${folderId('x')}`,
  );

  const cd = buildContentDisposition('เอกสาร TOR "ฉบับจริง".pdf');
  assert.match(cd, /^attachment; filename="[^"]+"; filename\*=UTF-8''/);
  assert.ok(!cd.includes('\r') && !cd.includes('\n'));
  assert.ok(cd.includes(encodeURIComponent('เอกสาร')));
});

test('parseDriveConfig handles dormant missing secrets and validates configured secrets', () => {
  assert.deepEqual(
    parseDriveConfig(() => undefined),
    { configured: false },
  );
  const root = folderId('root');
  const cfg = parseDriveConfig(
    (k) =>
      ({
        GOOGLE_DRIVE_CREDENTIALS: JSON.stringify(SECRET_FIXTURE),
        GOOGLE_DRIVE_ROOT_FOLDER_ID: `https://drive.google.com/drive/folders/${root}?usp=sharing`,
      })[k],
  );
  assert.equal(cfg.configured, true);
  assert.equal(cfg.rootFolderId, root);
  assert.throws(
    () => parseDriveConfig((k) => (k === 'GOOGLE_DRIVE_CREDENTIALS' ? '{bad' : '')),
    /misconfigured/,
  );
});

test('Dormant mode (no Google secrets): status & list succeed with 200 while upload, download & trash return 503 no_drive', async () => {
  const projId = uuid(1);
  const manualUrl = `https://drive.google.com/drive/folders/${folderId('manual')}`;
  const fake = makeFakeSupabase({
    user: { id: uuid(90), name: 'สมชาย', role: 'staff', active: true, menu_groups: null, menu_hidden: null },
    files: [{ id: uuid(87), owner_type: 'project', owner_id: projId, name: 'archived.pdf' }],
    projects: [
      {
        id: projId,
        code: 'PJ-2026-0001',
        name: 'โครงการทดสอบ',
        drive_folder_url: manualUrl,
        drive_folder_id: null,
      },
    ],
  });
  const handle = handler({
    client: fake.client,
    writeClient: fake.writeClient,
    env: () => undefined,
    fetchImpl: () => {
      throw new Error('must not call Google when unconfigured');
    },
  });

  const call = (body) =>
    handle(
      new Request('http://localhost/erp-drive', {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );

  assert.deepEqual(await (await call({ action: 'status' })).json(), { ok: true, connected: false });
  const listing = await (await call({ action: 'list', project_id: projId })).json();
  assert.equal(listing.files[0].name, 'archived.pdf');
  assert.equal(listing.folder_url, manualUrl);
  assert.equal((await call({ action: 'download', project_id: projId, file_id: uuid(77) })).status, 503);
  assert.equal((await call({ action: 'ensure_folder', project_id: projId })).status, 503);
});

test('Upload to per-type subfolder (root / <project> / <type name>), type rename sync, hidden type guard, streaming download auth, and cross-project guard', async (t) => {
  const projA = uuid(10);
  const projB = uuid(11);
  const torType = SEEDED_TYPES[0]; // เอกสาร TOR
  const catType = SEEDED_TYPES[1]; // แค็ตตาล็อก (Catalogue)
  const hiddenType = { ...SEEDED_TYPES[5], id: uuid(299), name: 'หมวดซ่อน', active: false };

  let currentUser = {
    id: uuid(93),
    name: 'พนักงานเทคนิค',
    role: 'staff',
    active: true,
    menu_groups: null,
    menu_hidden: null,
  };

  const state = makeFakeSupabase({
    getUser: () => currentUser,
    projects: [
      {
        id: projA,
        code: 'PJ-2026-0010',
        name: 'สำรวจแม่น้ำเจ้าพระยา',
        drive_folder_id: null,
        drive_folder_url: null,
      },
      {
        id: projB,
        code: 'PJ-2026-0011',
        name: 'ติดตั้งสถานีวัดลม',
        drive_folder_id: null,
        drive_folder_url: null,
      },
    ],
    docTypes: [...SEEDED_TYPES, hiddenType],
  });

  const drive = makeMockGoogleDrive();

  const handle = handler({
    client: state.client,
    writeClient: state.writeClient,
    env: (k) => (k === 'GOOGLE_DRIVE_CREDENTIALS' ? JSON.stringify(SECRET_FIXTURE) : ''),
    fetchImpl: drive.fetchImpl,
    tokenProvider: createTokenProvider({ fetchImpl: drive.fetchImpl }),
  });

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const out = await handle(
      new Request('http://localhost/erp-drive', {
        method: req.method,
        headers: req.headers,
        body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
      }),
    );
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}`;

  const uploadFile = async ({ projectId, typeId, name, bytes, note = '', attachmentId }) => {
    const form = new FormData();
    form.set('action', 'upload');
    if (attachmentId) form.set('attachment_id', attachmentId);
    form.set('owner_type', 'project');
    form.set('project_id', projectId);
    form.set('type_id', typeId);
    if (note) form.set('note', note);
    form.set('file', new File([bytes], name, { type: 'application/pdf' }));
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: 'Bearer valid-jwt' },
      body: form,
    });
    const text = await res.text();
    assertNoLeakedSecrets(text);
    return { status: res.status, data: JSON.parse(text) };
  };

  // 1. Rejects uploading into a hidden document type
  const hiddenUp = await uploadFile({
    projectId: projA,
    typeId: hiddenType.id,
    name: 'hidden.pdf',
    bytes: new Uint8Array([1, 2, 3]),
  });
  assert.equal(hiddenUp.status, 400);
  assert.equal(hiddenUp.data.code, 'type_inactive');

  // 2. Staff uploads Thai PDF into Project A -> "เอกสาร TOR":
  //    Verifies hierarchy: root ("ERP Survey - เอกสารโครงการ") -> "PJ-2026-0010 — สำรวจแม่น้ำเจ้าพระยา" -> "เอกสาร TOR" -> file
  const torContent = new TextEncoder().encode('%PDF-1.4 ร่างขอบเขตงาน TOR กรมชลประทาน 2570');
  const up1 = await uploadFile({
    projectId: projA,
    typeId: torType.id,
    name: 'ร่าง-TOR-สถานีวัดน้ำ.pdf',
    bytes: torContent,
    note: 'ฉบับประกาศวิจารณ์ครั้งที่ 1',
    attachmentId: uuid(800),
  });
  assert.equal(up1.status, 200);
  const savedFile1 = up1.data.file;
  assert.equal(savedFile1.name, 'ร่าง-TOR-สถานีวัดน้ำ.pdf');
  assert.equal(savedFile1.note, 'ฉบับประกาศวิจารณ์ครั้งที่ 1');
  assert.equal(savedFile1.uploaded_by_name, 'พนักงานเทคนิค');
  assert.equal(savedFile1.owner_type, 'project');
  assert.equal(savedFile1.owner_id, projA);
  assert.equal(savedFile1.type_id, torType.id);

  // Verify exact Drive folder tree: root -> projectFolder -> typeFolder -> driveFile
  const driveFileObj = drive.items.get(savedFile1.drive_file_id);
  const typeFolderObj = drive.items.get(up1.data.type_folder_id);
  const projectFolderObj = drive.items.get(up1.data.folder_id);
  const rootFolderObj = [...drive.items.values()].find((x) => x.appProperties?.erpRole === 'root');

  assert.ok(rootFolderObj, 'root folder created');
  assert.equal(rootFolderObj.name, DEFAULT_ROOT_FOLDER_NAME);
  assert.equal(projectFolderObj.name, 'PJ-2026-0010 — สำรวจแม่น้ำเจ้าพระยา');
  assert.deepEqual(projectFolderObj.parents, [rootFolderObj.id]);
  assert.equal(typeFolderObj.name, 'เอกสาร TOR');
  assert.deepEqual(typeFolderObj.parents, [projectFolderObj.id]);
  assert.deepEqual(driveFileObj.parents, [typeFolderObj.id]);
  assert.equal(drive.getPermissionCalls(), 0, 'Drive files remain private');

  const retry = await uploadFile({
    projectId: projA,
    typeId: torType.id,
    name: savedFile1.name,
    bytes: torContent,
    note: savedFile1.note,
    attachmentId: uuid(800),
  });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.file.drive_file_id, savedFile1.drive_file_id);
  assert.equal(state.fileRows.size, 1);

  // 3. Admin renames type "เอกสาร TOR" -> "TOR และคุณลักษณะเฉพาะ": next upload reuses same subfolder & syncs Drive folder name
  state.typeRows.set(torType.id, { ...torType, name: 'TOR และคุณลักษณะเฉพาะ' });
  const up2 = await uploadFile({
    projectId: projA,
    typeId: torType.id,
    name: 'ตารางเปรียบเทียบสเปก.pdf',
    bytes: new Uint8Array([9, 8, 7, 6]),
  });
  assert.equal(up2.status, 200);
  assert.equal(up2.data.type_folder_id, up1.data.type_folder_id);
  assert.equal(drive.items.get(up1.data.type_folder_id).name, 'TOR และคุณลักษณะเฉพาะ');

  // 4. Upload a file onto Project B ("แค็ตตาล็อก (Catalogue)") for cross-project isolation tests
  const upB = await uploadFile({
    projectId: projB,
    typeId: catType.id,
    name: 'Catalogue-Sensor.pdf',
    bytes: new Uint8Array([65, 66, 67, 68]),
  });
  assert.equal(upB.status, 200);
  const fileB = upB.data.file;

  // 5. Streaming download authorization:
  //    Switch caller to `viewer` (has NO Google access, read-only ERP role) -> can stream download Project A's file with Thai filename!
  currentUser = {
    id: uuid(91),
    name: 'ผู้ดูเอกสาร',
    role: 'viewer',
    active: true,
    menu_groups: null,
    menu_hidden: null,
  };

  state.typeRows.set(torType.id, { ...torType, active: false });
  const viewerUpload = await uploadFile({
    projectId: projA,
    typeId: catType.id,
    name: 'viewer.pdf',
    bytes: torContent,
  });
  assert.equal(viewerUpload.status, 403);
  const dlRes = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'download', project_id: projA, file_id: savedFile1.id }),
  });
  assert.equal(dlRes.status, 200);
  assert.equal(dlRes.headers.get('content-type'), 'application/octet-stream');
  assert.equal(dlRes.headers.get('x-erp-file-mime'), 'application/pdf');
  assert.equal(decodeURIComponent(dlRes.headers.get('x-erp-file-name') || ''), 'ร่าง-TOR-สถานีวัดน้ำ.pdf');
  assert.ok(
    (dlRes.headers.get('content-disposition') || '').includes(encodeURIComponent('ร่าง-TOR-สถานีวัดน้ำ.pdf')),
  );
  const downloadedBytes = new Uint8Array(await dlRes.arrayBuffer());
  assert.deepEqual(downloadedBytes, torContent);
  assert.equal(drive.getPermissionCalls(), 0, 'never makes Drive files public');

  // Unauthenticated download -> 401
  const dlNoAuth = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer invalid', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'download', project_id: projA, file_id: savedFile1.id }),
  });
  assert.equal(dlNoAuth.status, 401);

  // User with `projects/list` hidden via menu_hidden (0014) -> 403
  currentUser = { ...currentUser, menu_hidden: ['projects/list'] };
  const dlHiddenMenu = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'download', project_id: projA, file_id: savedFile1.id }),
  });
  assert.equal(dlHiddenMenu.status, 403);
  currentUser = { ...currentUser, menu_hidden: null };

  // 6. Cross-project guard on download (Project A requesting Project B's file ID AND raw Drive ID) -> 403!
  const crossDlDb = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'download', project_id: projA, file_id: fileB.id }),
  });
  assert.equal(crossDlDb.status, 403);

  const crossDlRaw = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'download', project_id: projA, file_id: fileB.drive_file_id }),
  });
  assert.equal(crossDlRaw.status, 400);

  // Even if a tampered DB row on Project A pointed to Project B's Drive file, Drive parent verification blocks it!
  const tamperedRowId = uuid(888);
  state.fileRows.set(tamperedRowId, {
    id: tamperedRowId,
    owner_type: 'project',
    owner_id: projA,
    type_id: torType.id,
    drive_folder_id: up1.data.type_folder_id,
    drive_file_id: fileB.drive_file_id,
    name: 'tampered.pdf',
    size_bytes: 4,
    mime_type: 'application/pdf',
    deleted_at: null,
  });
  const tamperedDl = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'download', project_id: projA, file_id: tamperedRowId }),
  });
  assert.equal(tamperedDl.status, 403);

  // Oversize Drive file > MAX_DRIVE_DOWNLOAD_BYTES refuses stream with 413
  drive.items.get(savedFile1.drive_file_id).size = String(MAX_DRIVE_DOWNLOAD_BYTES + 10);
  const tooBigDl = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'download', project_id: projA, file_id: savedFile1.id }),
  });
  assert.equal(tooBigDl.status, 413);
  drive.items.get(savedFile1.drive_file_id).size = String(torContent.byteLength);

  // 7. Trash authorization & cross-project trash guard:
  //    Staff cannot trash (403); Manager cannot trash Project B's file from Project A (403); Manager can trash Project A's own file (200)
  currentUser = {
    id: uuid(93),
    name: 'พนักงานเทคนิค',
    role: 'staff',
    active: true,
    menu_groups: null,
    menu_hidden: null,
  };
  const staffTrash = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'trash', project_id: projA, file_id: savedFile1.id }),
  });
  assert.equal(staffTrash.status, 403);

  currentUser = {
    id: uuid(94),
    name: 'ผู้จัดการโครงการ',
    role: 'manager',
    active: true,
    menu_groups: null,
    menu_hidden: null,
  };
  const crossTrash = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'trash', project_id: projA, file_id: fileB.id }),
  });
  assert.equal(crossTrash.status, 403);
  assert.equal(drive.items.get(fileB.drive_file_id).trashed, false);

  const okTrash = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'trash', project_id: projA, file_id: savedFile1.id }),
  });
  assert.equal(okTrash.status, 200);
  assert.equal(drive.items.get(savedFile1.drive_file_id).trashed, true);
  assert.ok(state.fileRows.get(savedFile1.id).deleted_at);
});

test('Upstream Google quota, auth errors, upload size limit, and rateGate behave safely with zero secret leaks', async () => {
  const projId = uuid(20);
  const pFolder = folderId('proj20');
  const torType = SEEDED_TYPES[0];
  const fake = makeFakeSupabase({
    user: { id: uuid(96), name: 'แอดมิน', role: 'admin', active: true, menu_groups: null, menu_hidden: null },
    projects: [
      {
        id: projId,
        code: 'PJ-20',
        name: 'Quota Test',
        drive_folder_id: pFolder,
        drive_folder_url: `https://drive.google.com/drive/folders/${pFolder}`,
      },
    ],
  });

  const quotaDrive = makeMockGoogleDrive({
    quotaExceeded: true,
    initialItems: [{ id: pFolder, name: 'PJ-20', mimeType: 'application/vnd.google-apps.folder' }],
  });
  const h2 = handler({
    client: fake.client,
    writeClient: fake.writeClient,
    env: (k) => (k === 'GOOGLE_DRIVE_CREDENTIALS' ? JSON.stringify(SECRET_FIXTURE) : ''),
    fetchImpl: quotaDrive.fetchImpl,
    tokenProvider: createTokenProvider({ fetchImpl: quotaDrive.fetchImpl }),
  });

  const form = new FormData();
  form.set('action', 'upload');
  form.set('project_id', projId);
  form.set('type_id', torType.id);
  form.set('file', new File([new Uint8Array([1, 2, 3])], 'a.pdf', { type: 'application/pdf' }));
  const r2 = await h2(
    new Request('http://localhost/erp-drive', {
      method: 'POST',
      headers: { authorization: 'Bearer valid-jwt' },
      body: form,
    }),
  );
  const t2 = await r2.text();
  assertNoLeakedSecrets(t2);
  assert.equal(r2.status, 507);
  assert.equal(JSON.parse(t2).code, 'drive_quota');

  const bigForm = new FormData();
  bigForm.set('action', 'upload');
  bigForm.set('project_id', projId);
  bigForm.set('type_id', torType.id);
  bigForm.set(
    'file',
    new File([new Uint8Array(MAX_DRIVE_UPLOAD_BYTES + 512)], 'huge.zip', { type: 'application/zip' }),
  );
  const bigRes = await h2(
    new Request('http://localhost/erp-drive', {
      method: 'POST',
      headers: { authorization: 'Bearer valid-jwt' },
      body: bigForm,
    }),
  );
  assert.equal(bigRes.status, 413);

  let now = 1000;
  const gate = rateGate(() => now, 2);
  assert.equal(gate('u1'), true);
  assert.equal(gate('u1'), true);
  assert.equal(gate('u1'), false);
  now += 600_001;
  assert.equal(gate('u1'), true);
});

test('Concurrent first attachments reserve a single private folder per level; listing and status use only ERP data', async () => {
  const projectId = uuid(301),
    type = SEEDED_TYPES[0],
    account = { id: uuid(302), role: 'staff', name: 'ผู้ทดสอบ', active: true };
  const manual = 'https://drive.google.com/drive/folders/' + folderId('manual');
  const db = makeFakeSupabase({
    user: account,
    projects: [{ id: projectId, code: 'TEST', name: 'ทดสอบ', drive_folder_url: manual }],
  });
  const drive = makeMockGoogleDrive();
  let requests = 0;
  const transport = (url, init) => {
    requests++;
    return drive.fetchImpl(url, init);
  };
  const handle = handler({
    client: db.client,
    writeClient: db.writeClient,
    env: (key) => (key === 'GOOGLE_DRIVE_CREDENTIALS' ? JSON.stringify(SECRET_FIXTURE) : ''),
    fetchImpl: transport,
    tokenProvider: createTokenProvider({ fetchImpl: transport }),
  });
  const call = (body) =>
    handle(
      new Request('http://localhost/erp-drive', {
        method: 'POST',
        headers: {
          authorization: 'Bearer valid-jwt',
          ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }),
        },
        body: body instanceof FormData ? body : JSON.stringify(body),
      }),
    );
  const attach = (name) => {
    const body = new FormData();
    body.set('type_id', type.id);
    body.set('project_id', projectId);
    body.set('file', new File(['fixture'], name, { type: 'text/plain' }));
    return call(body);
  };
  const [a, b] = await Promise.all([attach('one.txt'), attach('two.txt')]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const folders = [...drive.items.values()].filter(
    (f) => f.mimeType === 'application/vnd.google-apps.folder',
  );
  assert.equal(folders.length, 3);
  assert.equal(db.projectRows.get(projectId).drive_folder_url, manual);
  const before = requests;
  const status = await (await call({ action: 'status', project_id: projectId })).json();
  const listed = await (await call({ action: 'list', project_id: projectId })).json();
  assert.equal(status.connected, true);
  assert.notEqual(listed.folder_url, manual);
  assert.equal(listed.files.length, 2);
  assert.equal(requests, before);
  const first = listed.files[0],
    folder = drive.items.get(first.drive_folder_id);
  folder.permissions = [{ type: 'anyone' }];
  assert.equal((await call({ action: 'download', project_id: projectId, file_id: first.id })).status, 409);
  delete folder.permissions;
  account.menu_groups = ['finance'];
  assert.equal((await call({ action: 'list', project_id: projectId })).status, 403);
  account.menu_groups = null;
  account.active = false;
  assert.equal((await call({ action: 'download', project_id: projectId, file_id: first.id })).status, 403);
});
