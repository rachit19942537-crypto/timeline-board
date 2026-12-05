import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  MAX_DRIVE_UPLOAD_BYTES,
  DEFAULT_ROOT_FOLDER_NAME,
  parseDriveFolderUrl,
  validateDriveFolderUrl,
  extractDriveFolderId,
  buildProjectFolderName,
  sanitizeUploadFileName,
  formatDriveBytes,
  safeDriveWebUrl,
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

function makeFakeSupabase({ user, projects }) {
  const projectRows = new Map(projects.map((p) => [p.id, { ...p }]));
  return {
    projectRows,
    client: () => ({
      auth: {
        getUser: async (jwt) => ({
          data: { user: jwt === 'valid-jwt' ? { id: 'auth-uid-1' } : null },
          error: jwt === 'valid-jwt' ? null : { message: 'invalid jwt' },
        }),
      },
      from(table) {
        let filterId = null;
        let pendingUpdate = null;
        const q = {
          select() { return q; },
          update(patch) { pendingUpdate = patch; return q; },
          eq(col, val) {
            if (col === 'id' || col === 'auth_user_id') filterId = val;
            return q;
          },
          abortSignal(sig) {
            sig?.throwIfAborted?.();
            return q;
          },
          async maybeSingle() {
            if (table === 'erp_users') {
              if (filterId !== 'auth-uid-1' || !user) return { data: null, error: null };
              return { data: { ...user, auth_user_id: 'auth-uid-1' }, error: null };
            }
            if (table === 'erp_projects') {
              const row = projectRows.get(filterId);
              if (!row) return { data: null, error: null };
              if (pendingUpdate) {
                if (!['admin', 'manager', 'staff'].includes(user?.role)) {
                  return { data: null, error: null }; // RLS refusal
                }
                const next = { ...row, ...pendingUpdate };
                projectRows.set(filterId, next);
                return { data: { id: next.id }, error: null };
              }
              return { data: { ...row }, error: null };
            }
            throw new Error(`unexpected table ${table}`);
          },
        };
        return q;
      },
    }),
  };
}

function makeMockGoogleDrive({ initialItems = [], quotaExceeded = false, tokenInvalid = false } = {}) {
  const items = new Map();
  let seq = 1;
  let tokenCalls = 0;
  const pendingUploads = new Map();

  for (const it of initialItems) {
    items.set(it.id, { trashed: false, ...it });
  }

  const fetchImpl = async (rawUrl, init = {}) => {
    const url = new URL(String(rawUrl));
    const method = (init.method || 'GET').toUpperCase();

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
          headers: { Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${uploadId}` },
        });
      }
      if (method === 'PUT' && url.searchParams.has('upload_id')) {
        if (quotaExceeded) {
          return Response.json(
            { error: { errors: [{ reason: 'storageQuotaExceeded' }], message: 'Service Accounts do not have storage quota' } },
            { status: 403 },
          );
        }
        const pending = pendingUploads.get(url.searchParams.get('upload_id'));
        assert.ok(pending, 'missing resumable session');
        const bodyBytes = init.body instanceof Uint8Array ? init.body : new Uint8Array(await new Response(init.body).arrayBuffer());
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

    // 3. Drive v3 files collection (search / create folder)
    if (url.origin === 'https://www.googleapis.com' && url.pathname === '/drive/v3/files') {
      if (method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        const id = folderId(`created_${seq++}`);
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
        return Response.json({ files: list }, { status: 200 });
      }
    }

    // 4. Single Drive file / folder metadata & trash PATCH
    const itemMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (url.origin === 'https://www.googleapis.com' && itemMatch) {
      const id = decodeURIComponent(itemMatch[1]);
      const existing = items.get(id);
      if (!existing || existing.externalInaccessible) {
        return Response.json({ error: { message: 'File not found' } }, { status: 404 });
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

  return { items, fetchImpl, getTokenCalls: () => tokenCalls };
}

function assertNoLeakedSecrets(text) {
  assert.ok(!text.includes(SECRET_FIXTURE.client_secret), 'leaked client_secret');
  assert.ok(!text.includes(SECRET_FIXTURE.refresh_token), 'leaked refresh_token');
  assert.ok(!text.includes(ACCESS_TOKEN_FIXTURE), 'leaked access_token');
}

test('Google Drive folder URL validation accepts valid Drive folder URLs and rejects unsafe or non-folder URLs', () => {
  // Blank values are optional and valid
  assert.deepEqual(parseDriveFolderUrl(''), { ok: true, empty: true, id: null, url: null, error: '' });
  assert.equal(validateDriveFolderUrl('   '), '');

  // Standard, multi-account (/u/0/), mobile, trailing slash, usp=sharing, and resourcekey links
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
    assert.equal(validateDriveFolderUrl(input), '');
  }

  const withRk = parseDriveFolderUrl(`https://drive.google.com/drive/folders/${id}?resourcekey=0-AbCdEf_12&usp=sharing`);
  assert.equal(withRk.ok, true);
  assert.equal(withRk.url, `https://drive.google.com/drive/folders/${id}?resourcekey=0-AbCdEf_12`);

  // Rejects non-folder links, wrong protocols, wrong domains, and malformed IDs
  const badInputs = [
    'not-a-url',
    `http://drive.google.com/drive/folders/${id}`,
    'javascript:alert(1)',
    `https://drive.google.com:8443/drive/folders/${id}`,
    `https://user:pass@drive.google.com/drive/folders/${id}`,
    `https://drive.google.com.evil.example/drive/folders/${id}`,
    `https://evil.example/drive/folders/${id}`,
    `https://docs.google.com/spreadsheets/d/${id}/edit`,
    `https://drive.google.com/file/d/${id}/view?usp=sharing`,
    `https://drive.google.com/open?id=${id}`,
    'https://drive.google.com/drive/my-drive',
    'https://drive.google.com/drive/folders/short',
    `https://drive.google.com/drive/folders/${id}?resourcekey=bad<script>`,
    `https://drive.google.com/drive/folders/${'a'.repeat(500)}`,
  ];
  for (const bad of badInputs) {
    const res = parseDriveFolderUrl(bad);
    assert.equal(res.ok, false, `expected invalid: ${bad}`);
    assert.ok(validateDriveFolderUrl(bad).length > 0);
  }

  assert.equal(extractDriveFolderId(id), id);
  assert.equal(extractDriveFolderId(`https://drive.google.com/drive/u/0/folders/${id}?usp=sharing`), id);
  assert.equal(extractDriveFolderId('https://drive.google.com/file/d/1234567890123/view'), null);
});

test('Pure helpers format folder names, sanitize filenames, and format file sizes safely', () => {
  assert.equal(
    buildProjectFolderName({ code: 'PJ-2026-0008', name: 'สำรวจรังวัด/ติดตั้ง\nสถานีวัดน้ำ' }),
    'PJ-2026-0008 — สำรวจรังวัด ติดตั้ง สถานีวัดน้ำ',
  );
  assert.equal(sanitizeUploadFileName('C:\\fakepath\\สัญญาจ้าง งวดที่ 1.pdf'), 'สัญญาจ้าง งวดที่ 1.pdf');
  assert.equal(sanitizeUploadFileName('../../.env'), 'env');
  assert.equal(sanitizeUploadFileName('...'), '');
  assert.equal(formatDriveBytes(0), '0 B');
  assert.equal(formatDriveBytes(1536), '1.5 KB');
  assert.equal(formatDriveBytes(2 * 1024 * 1024), '2 MB');
  assert.equal(formatDriveBytes(null), '—');
  assert.equal(safeDriveWebUrl(folderId('x'), 'javascript:alert(1)', true), `https://drive.google.com/drive/folders/${folderId('x')}`);
});

test('parseDriveConfig handles dormant missing secrets and validates configured secrets', () => {
  assert.deepEqual(parseDriveConfig(() => undefined), { configured: false });
  assert.deepEqual(parseDriveConfig(() => '   '), { configured: false });

  const root = folderId('root');
  const cfg = parseDriveConfig((k) => ({
    GOOGLE_DRIVE_CREDENTIALS: JSON.stringify(SECRET_FIXTURE),
    GOOGLE_DRIVE_ROOT_FOLDER_ID: `https://drive.google.com/drive/folders/${root}?usp=sharing`,
  }[k]));
  assert.equal(cfg.configured, true);
  assert.equal(cfg.rootFolderId, root);

  assert.throws(() => parseDriveConfig((k) => (k === 'GOOGLE_DRIVE_CREDENTIALS' ? '{bad-json' : '')), /misconfigured/);
  assert.throws(() => parseDriveConfig((k) => (k === 'GOOGLE_DRIVE_CREDENTIALS' ? '{"client_id":"only"}' : '')), /misconfigured/);
  assert.throws(
    () => parseDriveConfig((k) => ({
      GOOGLE_DRIVE_CREDENTIALS: JSON.stringify(SECRET_FIXTURE),
      GOOGLE_DRIVE_ROOT_FOLDER_ID: 'bad',
    }[k])),
    /misconfigured/,
  );
});

test('Dormant mode (no Google secrets): status & list succeed cleanly while write actions refuse with 503 no_drive', async () => {
  const projId = uuid(1);
  const manualUrl = `https://drive.google.com/drive/folders/${folderId('manual')}`;
  const fake = makeFakeSupabase({
    user: { id: uuid(90), name: 'สมชาย', role: 'staff', active: true, menu_groups: null },
    projects: [{ id: projId, code: 'PJ-2026-0001', name: 'โครงการทดสอบ', drive_folder_url: manualUrl, drive_folder_id: null }],
  });
  const handle = handler({
    client: fake.client,
    env: () => undefined,
    fetchImpl: () => { throw new Error('must not call Google when unconfigured'); },
  });

  const call = (body) => handle(new Request('http://localhost/erp-drive', {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));

  const st = await call({ action: 'status' });
  assert.equal(st.status, 200);
  assert.deepEqual(await st.json(), { ok: true, connected: false });

  const ls = await call({ action: 'list', project_id: projId });
  assert.equal(ls.status, 200);
  assert.deepEqual(await ls.json(), {
    ok: true,
    connected: false,
    has_folder: false,
    folder_url: manualUrl,
    files: [],
  });

  const mk = await call({ action: 'ensure_folder', project_id: projId });
  assert.equal(mk.status, 503);
  assert.equal((await mk.json()).code, 'no_drive');
});

test('JWT, active status, menu_groups, and role permissions (viewer read, staff write, manager/admin trash)', async () => {
  const projId = uuid(2);
  const pFolder = folderId('proj2');
  const fId = fileId('doc1');
  let currentUser = { id: uuid(91), name: 'ผู้ดู', role: 'viewer', active: true, menu_groups: null };

  const fake = makeFakeSupabase({
    user: currentUser,
    projects: [{
      id: projId,
      code: 'PJ-2026-0002',
      name: 'งานรังวัด',
      drive_folder_id: pFolder,
      drive_folder_url: `https://drive.google.com/drive/folders/${pFolder}`,
    }],
  });
  const drive = makeMockGoogleDrive({
    initialItems: [
      { id: pFolder, name: 'PJ-2026-0002 — งานรังวัด', mimeType: 'application/vnd.google-apps.folder' },
      { id: fId, name: 'spec.pdf', mimeType: 'application/pdf', size: '1024', parents: [pFolder] },
    ],
  });

  // Dynamic user wrapper
  const handle = handler({
    client: (auth, sig) => makeFakeSupabase({
      user: currentUser,
      projects: [...fake.projectRows.values()],
    }).client(auth, sig),
    env: (k) => (k === 'GOOGLE_DRIVE_CREDENTIALS' ? JSON.stringify(SECRET_FIXTURE) : ''),
    fetchImpl: drive.fetchImpl,
    tokenProvider: createTokenProvider({ fetchImpl: drive.fetchImpl }),
  });

  const postJson = (body, jwt = 'valid-jwt') => handle(new Request('http://localhost/erp-drive', {
    method: 'POST',
    headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));

  // Invalid JWT -> 401
  assert.equal((await postJson({ action: 'status' }, 'bad-jwt')).status, 401);

  // Viewer can list, cannot ensure_folder or trash
  assert.equal((await postJson({ action: 'list', project_id: projId })).status, 200);
  assert.equal((await postJson({ action: 'ensure_folder', project_id: projId })).status, 403);
  assert.equal((await postJson({ action: 'trash', project_id: projId, file_id: fId })).status, 403);

  // Menu group hiding 'projects' blocks non-admin, but admin always passes
  currentUser = { id: uuid(91), name: 'พนักงานซื้อ', role: 'staff', active: true, menu_groups: ['purchase'] };
  assert.equal((await postJson({ action: 'list', project_id: projId })).status, 403);
  currentUser = { id: uuid(99), name: 'แอดมิน', role: 'admin', active: true, menu_groups: ['purchase'] };
  assert.equal((await postJson({ action: 'list', project_id: projId })).status, 200);

  // Inactive user -> 403
  currentUser = { id: uuid(92), name: 'ลาออก', role: 'manager', active: false, menu_groups: null };
  assert.equal((await postJson({ action: 'list', project_id: projId })).status, 403);

  // Staff can ensure_folder, still cannot trash
  currentUser = { id: uuid(93), name: 'พนักงานโครงการ', role: 'staff', active: true, menu_groups: null };
  assert.equal((await postJson({ action: 'ensure_folder', project_id: projId })).status, 200);
  assert.equal((await postJson({ action: 'trash', project_id: projId, file_id: fId })).status, 403);

  // Manager can trash
  currentUser = { id: uuid(94), name: 'ผู้จัดการโครงการ', role: 'manager', active: true, menu_groups: null };
  const tr = await postJson({ action: 'trash', project_id: projId, file_id: fId });
  assert.equal(tr.status, 200);
  assert.equal(drive.items.get(fId).trashed, true);
});

test('End-to-end HTTP flow: auto-root & configured-root folder creation, multipart upload, listing, IDOR trash guard, and zero secret leaks', async (t) => {
  const projA = uuid(10);
  const projB = uuid(11);
  const projExternal = uuid(12);
  const externalFolder = folderId('external_manual');

  const fake = makeFakeSupabase({
    user: { id: uuid(95), name: 'วิศวกร ทดสอบ', role: 'manager', active: true, menu_groups: null },
    projects: [
      { id: projA, code: 'PJ-2026-0010', name: 'สำรวจแม่น้ำเจ้าพระยา', drive_folder_id: null, drive_folder_url: null },
      { id: projB, code: 'PJ-2026-0011', name: 'ติดตั้งสถานีวัดลม', drive_folder_id: null, drive_folder_url: null },
      {
        id: projExternal,
        code: 'PJ-2026-0012',
        name: 'โครงการลิงก์เดิม',
        drive_folder_id: null,
        drive_folder_url: `https://drive.google.com/drive/folders/${externalFolder}`,
      },
    ],
  });

  const drive = makeMockGoogleDrive({
    initialItems: [
      { id: externalFolder, name: 'Manual Folder', mimeType: 'application/vnd.google-apps.folder', externalInaccessible: true },
    ],
  });

  const handle = handler({
    client: fake.client,
    env: (k) => (k === 'GOOGLE_DRIVE_CREDENTIALS' ? JSON.stringify(SECRET_FIXTURE) : ''),
    fetchImpl: drive.fetchImpl,
    tokenProvider: createTokenProvider({ fetchImpl: drive.fetchImpl }),
  });

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyBuf = Buffer.concat(chunks);
    const out = await handle(new Request('http://localhost/erp-drive', {
      method: req.method,
      headers: req.headers,
      body: req.method === 'POST' ? bodyBuf : undefined,
    }));
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}`;

  const callJson = async (body) => {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    assertNoLeakedSecrets(text);
    return { status: r.status, headers: r.headers, data: JSON.parse(text) };
  };

  // 1. Ensure folder on Project A: auto-creates root folder + project folder ("PJ-2026-0010 — สำรวจแม่น้ำเจ้าพระยา")
  const ens1 = await callJson({ action: 'ensure_folder', project_id: projA });
  assert.equal(ens1.status, 200);
  assert.equal(ens1.headers.get('cache-control'), 'no-store');
  assert.equal(ens1.data.created, true);
  assert.equal(ens1.data.folder_name, 'PJ-2026-0010 — สำรวจแม่น้ำเจ้าพระยา');
  assert.equal(fake.projectRows.get(projA).drive_folder_id, ens1.data.folder_id);
  assert.equal(fake.projectRows.get(projA).drive_folder_url, `https://drive.google.com/drive/folders/${ens1.data.folder_id}`);

  const roots = [...drive.items.values()].filter((x) => x.appProperties?.erpRole === 'root');
  assert.equal(roots.length, 1);
  assert.equal(roots[0].name, DEFAULT_ROOT_FOLDER_NAME);

  // Calling ensure_folder again reuses the same folder idempotently
  const ensAgain = await callJson({ action: 'ensure_folder', project_id: projA });
  assert.equal(ensAgain.data.created, false);
  assert.equal(ensAgain.data.folder_id, ens1.data.folder_id);

  // 2. Multipart upload directly onto Project B (which has NO folder yet -> auto-creates folder under same root + uploads file)
  const form = new FormData();
  form.set('action', 'upload');
  form.set('project_id', projB);
  const pdfBytes = new TextEncoder().encode('%PDF-1.4 สัญญาจ้างสำรวจ');
  form.set('file', new File([pdfBytes], 'สัญญาจ้าง-งวด1.pdf', { type: 'application/pdf' }));

  const upRes = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt' },
    body: form,
  });
  const upText = await upRes.text();
  assertNoLeakedSecrets(upText);
  assert.equal(upRes.status, 200);
  const upJson = JSON.parse(upText);
  assert.equal(upJson.file.name, 'สัญญาจ้าง-งวด1.pdf');
  assert.equal(upJson.file.size, pdfBytes.byteLength);
  assert.equal(upJson.file.uploader, 'วิศวกร ทดสอบ');
  assert.ok(fake.projectRows.get(projB).drive_folder_id);

  // OAuth token was cached across all calls above (only 1 token exchange!)
  assert.equal(drive.getTokenCalls(), 1);

  // 3. List Project B files
  const listB = await callJson({ action: 'list', project_id: projB });
  assert.equal(listB.status, 200);
  assert.equal(listB.data.has_folder, true);
  assert.equal(listB.data.files.length, 1);
  assert.equal(listB.data.files[0].name, 'สัญญาจ้าง-งวด1.pdf');

  // 4. Cross-project trash guard: cannot trash Project B's file by passing Project A's ID
  const crossTrash = await callJson({ action: 'trash', project_id: projA, file_id: upJson.file.id });
  assert.equal(crossTrash.status, 403);
  assert.equal(drive.items.get(upJson.file.id).trashed, false);

  // Cannot trash a folder via file_id
  const folderTrash = await callJson({ action: 'trash', project_id: projB, file_id: upJson.folder_id });
  assert.equal(folderTrash.status, 403);

  // Valid trash on Project B moves the file to trash and removes it from list
  const okTrash = await callJson({ action: 'trash', project_id: projB, file_id: upJson.file.id });
  assert.equal(okTrash.status, 200);
  const listBAfter = await callJson({ action: 'list', project_id: projB });
  assert.equal(listBAfter.data.files.length, 0);

  // 5. External manual folder link on projExternal: list reports external_link_only cleanly (200), upload refuses overwrite (409)
  const listExt = await callJson({ action: 'list', project_id: projExternal });
  assert.equal(listExt.status, 200);
  assert.equal(listExt.data.external_link_only, true);
  assert.equal(listExt.data.folder_url, `https://drive.google.com/drive/folders/${externalFolder}`);

  const extForm = new FormData();
  extForm.set('action', 'upload');
  extForm.set('project_id', projExternal);
  extForm.set('file', new File([pdfBytes], 'test.pdf', { type: 'application/pdf' }));
  const extUp = await fetch(endpoint, { method: 'POST', headers: { authorization: 'Bearer valid-jwt' }, body: extForm });
  assert.equal(extUp.status, 409);

  // 6. Empty file (400) and oversize file > 20 MB (413)
  const emptyForm = new FormData();
  emptyForm.set('action', 'upload');
  emptyForm.set('project_id', projA);
  emptyForm.set('file', new File([], 'empty.pdf', { type: 'application/pdf' }));
  const emptyUp = await fetch(endpoint, { method: 'POST', headers: { authorization: 'Bearer valid-jwt' }, body: emptyForm });
  assert.equal(emptyUp.status, 400);

  const bigForm = new FormData();
  bigForm.set('action', 'upload');
  bigForm.set('project_id', projA);
  bigForm.set('file', new File([new Uint8Array(MAX_DRIVE_UPLOAD_BYTES + 1024)], 'huge.zip', { type: 'application/zip' }));
  const bigUp = await fetch(endpoint, { method: 'POST', headers: { authorization: 'Bearer valid-jwt' }, body: bigForm });
  assert.equal(bigUp.status, 413);
});

test('Upstream Google quota and auth errors return safe error codes without leaking credentials', async () => {
  const projId = uuid(20);
  const pFolder = folderId('proj20');
  const fake = makeFakeSupabase({
    user: { id: uuid(96), name: 'แอดมิน', role: 'admin', active: true, menu_groups: null },
    projects: [{ id: projId, code: 'PJ-20', name: 'Quota Test', drive_folder_id: pFolder, drive_folder_url: `https://drive.google.com/drive/folders/${pFolder}` }],
  });

  // Token invalid
  const badTokenDrive = makeMockGoogleDrive({ tokenInvalid: true });
  const h1 = handler({
    client: fake.client,
    env: (k) => (k === 'GOOGLE_DRIVE_CREDENTIALS' ? JSON.stringify(SECRET_FIXTURE) : ''),
    fetchImpl: badTokenDrive.fetchImpl,
    tokenProvider: createTokenProvider({ fetchImpl: badTokenDrive.fetchImpl }),
  });
  const r1 = await h1(new Request('http://localhost/erp-drive', {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'list', project_id: projId }),
  }));
  const t1 = await r1.text();
  assertNoLeakedSecrets(t1);
  assert.equal(r1.status, 502);
  assert.equal(JSON.parse(t1).code, 'drive_auth_failed');

  // Quota exceeded on upload
  const quotaDrive = makeMockGoogleDrive({
    quotaExceeded: true,
    initialItems: [{ id: pFolder, name: 'PJ-20', mimeType: 'application/vnd.google-apps.folder' }],
  });
  const h2 = handler({
    client: fake.client,
    env: (k) => (k === 'GOOGLE_DRIVE_CREDENTIALS' ? JSON.stringify(SECRET_FIXTURE) : ''),
    fetchImpl: quotaDrive.fetchImpl,
    tokenProvider: createTokenProvider({ fetchImpl: quotaDrive.fetchImpl }),
  });
  const form = new FormData();
  form.set('action', 'upload');
  form.set('project_id', projId);
  form.set('file', new File([new Uint8Array([1, 2, 3])], 'a.pdf', { type: 'application/pdf' }));
  const r2 = await h2(new Request('http://localhost/erp-drive', {
    method: 'POST',
    headers: { authorization: 'Bearer valid-jwt' },
    body: form,
  }));
  const t2 = await r2.text();
  assertNoLeakedSecrets(t2);
  assert.equal(r2.status, 507);
  assert.equal(JSON.parse(t2).code, 'drive_quota');

  // Rate gate bounds bursts cleanly
  let now = 1000;
  const gate = rateGate(() => now, 3);
  assert.equal(gate('u1'), true);
  assert.equal(gate('u1'), true);
  assert.equal(gate('u1'), true);
  assert.equal(gate('u1'), false);
  now += 600_001;
  assert.equal(gate('u1'), true);
});
