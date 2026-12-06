// Edge function erp-price-image (pictures of the price-breakdown catalog in Google Drive), run against doubles of
// Supabase and Google: no network. All names, ids and secrets here are invented.
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { handler, priceFolderId, decodePicture, multipartBody, MESSAGES, MAX_UPLOAD_BYTES, FOLDER_NAME } from '../supabase/functions/erp-price-image/service.js';

const FOLDER = 'FOLDERfolderFOLDERfolder01', OLD = 'OLDfileOLDfileOLDfileOLD01', NEW = 'NEWfileNEWfileNEWfileNEW01', ELSE = 'ELSEfileELSEfileELSEfile01';
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const CREDS = JSON.stringify({ client_id: 'test-client', client_secret: 'test-secret', refresh_token: 'test-refresh-token' });

/** A world: ERP users and catalog rows on one side, Drive files on the other. */
function world({ role = 'staff', access = true, secrets = { GOOGLE_DRIVE_CREDENTIALS: CREDS, PRICE_IMAGE_FOLDER_ID: FOLDER }, catalog, files } = {}) {
  const w = {
    catalog: catalog || [{ code: 'I001', name: 'TEST หัววัด', image: OLD, deleted_at: null }, { code: 'I002', name: 'TEST สาย', image: '', deleted_at: null },
      { code: 'I003', name: 'TEST นอกโฟลเดอร์', image: ELSE, deleted_at: null }, { code: 'I009', name: 'TEST ลบแล้ว', image: 'GONEfileGONEfileGONEfile01', deleted_at: '2026-01-01' }],
    files: files || { [OLD]: { parents: [FOLDER], mime: 'image/jpeg', bytes: JPEG }, [ELSE]: { parents: ['SOMEWHEREelseSOMEWHERE01'], mime: 'image/png', bytes: PNG } },
    drive: [], notes: [], serviceWrites: [], userWrites: 0, made: 0, driveFail: null, linkFail: false,
  };
  const query = (table, writer) => {
    const q = { filters: [], op: 'select' };
    const run = () => {
      if (table === 'erp_users') return { data: { role, active: true }, error: null };
      assert.equal(table, 'erp_price_catalog');
      let rows = w.catalog.filter((r) => q.filters.every(([k, v]) => (v === null ? r[k] === null : r[k] === v)));
      if (q.op === 'update') {
        if (!writer) { w.userWrites++; return { data: null, error: { message: 'permission denied' } }; }
        if (w.linkFail) return { data: null, error: { message: 'down' } };
        rows.forEach((r) => Object.assign(r, q.body)); w.serviceWrites.push([q.filters, q.body]);
        return { data: rows.map((r) => ({ code: r.code })), error: null };
      }
      if (q.limit) rows = rows.slice(0, q.limit);
      rows = rows.map((r) => ({ ...r }));
      return { data: q.single ? (rows[0] || null) : rows, error: null };
    };
    const chain = { select() { return chain; }, update(body) { q.op = 'update'; q.body = body; return chain; }, eq(k, v) { q.filters.push([k, v]); return chain; },
      is(k, v) { q.filters.push([k, v]); return chain; }, limit(n) { q.limit = n; return chain; }, maybeSingle() { q.single = true; return Promise.resolve(run()); },
      then(a, b) { return Promise.resolve(run()).then(a, b); } };
    return chain;
  };
  const client = (auth) => ({
    auth: { getUser: async () => (auth === 'Bearer good' ? { data: { user: { id: 'user-1' } }, error: null } : { data: null, error: { message: 'bad' } }) },
    from: (table) => query(table, false),
    rpc: async (fn, args) => {
      if (fn === 'erp_price_access') return { data: access, error: null };
      if (fn === 'erp_price_write') return { data: access && ['admin', 'manager', 'staff'].includes(role), error: null };
      if (fn === 'erp_price_note') { w.notes.push([args.p_action, args.p_ref]); return { data: null, error: null }; }
      return { data: null, error: { message: 'no ' + fn } };
    },
  });
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'test-access', expires_in: 3600 });
    assert.equal(u.hostname, 'www.googleapis.com');
    assert.equal(init.headers.Authorization, 'Bearer test-access');
    const method = init.method || 'GET';
    w.drive.push(method + ' ' + u.pathname + u.search);
    if (w.driveFail) return Response.json({ error: { errors: [{ reason: w.driveFail.reason || '' }] } }, { status: w.driveFail.status });
    if (u.pathname === '/upload/drive/v3/files') {
      const text = new TextDecoder('latin1').decode(init.body);
      const meta = JSON.parse(new TextDecoder().decode(init.body).split('\r\n\r\n')[1].split('\r\n--')[0]);
      w.uploaded = { meta, type: init.headers['Content-Type'], size: init.body.length, hasJpeg: text.includes('\xff\xd8\xff') };
      if (!meta.parents?.includes(FOLDER)) return Response.json({ error: { errors: [{ reason: 'notFound' }] } }, { status: 404 });
      w.files[NEW] = { parents: meta.parents, mime: 'image/jpeg', bytes: JPEG };
      return Response.json({ id: NEW });
    }
    if (u.pathname === '/drive/v3/files' && method === 'POST') { w.made++; w.folder = JSON.parse(init.body); return Response.json({ id: 'MADEfolderMADEfolderMADE01', name: w.folder.name }); }
    const id = decodeURIComponent(u.pathname.split('/').pop());
    const file = w.files[id];
    if (!file) return Response.json({ error: { errors: [{ reason: 'notFound' }] } }, { status: 404 });
    if (method === 'PATCH') { Object.assign(file, JSON.parse(init.body)); return Response.json({ id, trashed: file.trashed }); }
    if (u.searchParams.get('alt') === 'media') return new Response(file.bytes, { headers: { 'Content-Type': file.mime, 'Content-Length': String(file.bytes.length) } });
    return Response.json({ id, parents: file.parents, trashed: !!file.trashed });
  };
  w.call = async (body, { auth = 'Bearer good', method = 'POST' } = {}) => {
    const run = handler({ client, writeClient: () => ({ from: (table) => query(table, true) }), env: (k) => secrets[k], fetchImpl, clock: () => Date.UTC(2026, 11, 6, 3, 4, 5) });
    const res = await run(new Request('https://erp.test/functions/v1/erp-price-image', { method, headers: { ...(auth ? { authorization: auth } : {}), 'content-type': 'application/json' },
      body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined }));
    const type = res.headers.get('content-type') || '';
    return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer()) };
  };
  return w;
}

test('who may call: signed in, the price menu right, write right for changes', async () => {
  let w = world();
  assert.equal((await w.call({ action: 'status' }, { auth: null })).body.code, 'session_expired');
  assert.equal((await w.call({ action: 'status' }, { auth: 'Bearer stolen' })).status, 401);
  assert.equal((await w.call({ action: 'status' }, { method: 'GET' })).status, 405);
  assert.equal((await w.call({ action: 'nope' })).body.code, 'bad_request');
  assert.equal((await w.call('not json')).body.code, 'bad_request');
  assert.deepEqual((await w.call({ action: 'status' })).body, { ok: true, drive: true, folder: true });
  // no right on the menu entry: nothing, not even viewing
  w = world({ access: false });
  for (const body of [{ action: 'view', id: OLD }, { action: 'upload', code: 'I001', data: b64(JPEG), mime: 'image/jpeg' }, { action: 'remove', code: 'I001' }, { action: 'status' }]) {
    const res = await w.call(body);
    assert.deepEqual([res.status, res.body.code], [403, 'not_allowed']);
  }
  assert.equal(w.drive.length, 0);
  // view-only: sees pictures, changes none
  w = world({ role: 'viewer' });
  assert.equal((await w.call({ action: 'view', id: OLD })).status, 200);
  for (const body of [{ action: 'upload', code: 'I001', data: b64(JPEG), mime: 'image/jpeg' }, { action: 'remove', code: 'I001' }, { action: 'make_folder' }]) {
    const res = await w.call(body);
    assert.deepEqual([res.status, res.body.code, res.body.message], [403, 'not_allowed', MESSAGES.not_allowed]);
  }
  assert.equal(w.serviceWrites.length, 0);
  assert.equal(w.catalog[0].image, OLD);
  assert.ok(!w.drive.some((d) => d.startsWith('PATCH') || d.startsWith('POST')));
});

test('view: streams a private picture that a catalog item points at, and nothing else', async () => {
  const w = world();
  const res = await w.call({ action: 'view', id: OLD });
  assert.equal(res.status, 200);
  assert.deepEqual([...res.body], [...JPEG]);
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.equal(res.headers.get('x-erp-file-mime'), 'image/jpeg');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(w.drive, ['GET /drive/v3/files/' + OLD + '?alt=media']);
  // a file outside the price folder that an item points at (a picture of the old site) is shown too
  assert.equal((await w.call({ action: 'view', id: ELSE })).headers.get('x-erp-file-mime'), 'image/png');
  // a Drive file no item points at, the picture of a deleted item, a made-up id: not served, Drive is not asked
  const before = w.drive.length;
  w.files.SECRETdocSECRETdocSECRET01 = { parents: ['x'], mime: 'image/jpeg', bytes: JPEG };
  for (const id of ['SECRETdocSECRETdocSECRET01', 'GONEfileGONEfileGONEfile01', '../' + OLD, '', 'short']) {
    const r = await w.call({ action: 'view', id });
    assert.ok([400, 404].includes(r.status), id);
  }
  assert.equal(w.drive.length, before);
  // the file is gone in Drive, or the ERP's Google account may not open it
  delete w.files[ELSE];
  let r = await w.call({ action: 'view', id: ELSE });
  assert.deepEqual([r.status, r.body.code, r.body.message], [404, 'not_readable', MESSAGES.not_readable]);
  // not a picture (a document somebody linked by hand in the database): refused
  w.files[OLD].mime = 'application/pdf';
  assert.equal((await w.call({ action: 'view', id: OLD })).body.code, 'not_readable');
  w.files[OLD].mime = 'image/svg+xml';
  assert.equal((await w.call({ action: 'view', id: OLD })).body.code, 'not_readable');
});

test('upload: new file in the price folder, item points at it, the old picture goes to the Drive trash', async () => {
  const w = world();
  const res = await w.call({ action: 'upload', code: 'I001', data: b64(JPEG), mime: 'image/jpeg' });
  assert.deepEqual([res.status, res.body], [200, { ok: true, code: 'I001', image: NEW, trashed: true }]);
  assert.deepEqual(w.uploaded.meta, { name: 'I001-20261206030405.jpg', parents: [FOLDER], appProperties: { erpPriceCode: 'I001' }, description: 'TEST หัววัด' });
  assert.match(w.uploaded.type, /^multipart\/related; boundary=erp[0-9a-f]{32}$/);
  assert.ok(w.uploaded.hasJpeg);
  assert.equal(w.catalog[0].image, NEW);
  assert.deepEqual(w.serviceWrites, [[[['code', 'I001']], { image: NEW }]]);   // written with the service role only
  assert.equal(w.userWrites, 0);
  assert.equal(w.files[OLD].trashed, true);   // trash, not a hard delete
  assert.ok(!w.drive.some((d) => d.startsWith('DELETE')));
  assert.ok(w.drive.some((d) => d.startsWith('POST /upload/drive/v3/files?uploadType=multipart')));
  assert.deepEqual(w.notes, [['image', 'I001']]);
  // first picture of an item: nothing to trash
  let r = await w.call({ action: 'upload', code: 'I002', data: b64(PNG), mime: 'image/png' });
  assert.deepEqual([r.body.image, r.body.trashed, w.uploaded.meta.name], [NEW, false, 'I002-20261206030405.png']);
  // replacing a picture that lives outside the price folder: only unlinked, the file is left alone
  r = await w.call({ action: 'upload', code: 'I003', data: b64(JPEG), mime: 'image/jpeg' });
  assert.equal(r.body.trashed, false);
  assert.equal(w.files[ELSE].trashed, undefined);
  assert.equal(w.catalog[2].image, NEW);
});

test('upload: what is refused', async () => {
  const w = world();
  const bad = async (body, code, status) => { const r = await w.call({ action: 'upload', code: 'I001', mime: 'image/jpeg', data: b64(JPEG), ...body }); assert.deepEqual([r.status, r.body.code], [status, code], JSON.stringify(body).slice(0, 60)); };
  await bad({ code: 'I404' }, 'not_found', 404);
  await bad({ code: 'I009' }, 'not_found', 404);          // deleted item
  await bad({ code: '' }, 'bad_request', 400);
  await bad({ data: b64(PNG) }, 'bad_image', 400);        // says JPEG, is PNG
  await bad({ data: b64(Uint8Array.from([60, 115, 118, 103])), mime: 'image/svg+xml' }, 'bad_image', 400);
  await bad({ data: '<script>' }, 'bad_image', 400);
  await bad({ data: '' }, 'bad_image', 400);
  await bad({ data: 'A'.repeat(Math.ceil(MAX_UPLOAD_BYTES * 4 / 3) + 8) }, 'too_large', 413);
  assert.equal(w.catalog[0].image, OLD);
  assert.ok(!w.drive.some((d) => d.startsWith('POST')));
  // Drive is full / refuses the folder
  w.driveFail = { status: 403, reason: 'storageQuotaExceeded' };
  await bad({}, 'drive_quota', 507);
  w.driveFail = { status: 404, reason: 'notFound' };
  await bad({}, 'folder_inaccessible', 502);
  w.driveFail = { status: 401 };
  await bad({}, 'drive_auth_failed', 502);
  w.driveFail = null;
  assert.equal(w.catalog[0].image, OLD);
  // the file reached Drive but the item could not be pointed at it: the new file is trashed, the old picture stays
  w.linkFail = true;
  await bad({}, 'write_failed', 502);
  assert.equal(w.files[NEW].trashed, true);
  assert.equal(w.files[OLD].trashed, undefined);
  assert.equal(w.catalog[0].image, OLD);
});

test('remove: unlinks the item and trashes the file only when it lives in the price folder', async () => {
  const w = world();
  let r = await w.call({ action: 'remove', code: 'I001' });
  assert.deepEqual(r.body, { ok: true, code: 'I001', image: '', trashed: true });
  assert.equal(w.catalog[0].image, '');
  assert.equal(w.files[OLD].trashed, true);
  r = await w.call({ action: 'remove', code: 'I003' });
  assert.deepEqual(r.body, { ok: true, code: 'I003', image: '', trashed: false });
  assert.equal(w.files[ELSE].trashed, undefined);
  r = await w.call({ action: 'remove', code: 'I002' });   // has no picture
  assert.deepEqual(r.body, { ok: true, code: 'I002', image: '' });
  assert.ok(!w.drive.some((d) => d.startsWith('DELETE')));
  // Drive is down: the item is unlinked all the same
  const w2 = world(); w2.driveFail = { status: 500 };
  r = await w2.call({ action: 'remove', code: 'I001' });
  assert.deepEqual([r.status, r.body.trashed, w2.catalog[0].image], [200, false, '']);
});

test('secrets: without the folder old pictures still show and upload says so in Thai; without Drive nothing works', async () => {
  let w = world({ secrets: { GOOGLE_DRIVE_CREDENTIALS: CREDS } });
  assert.deepEqual((await w.call({ action: 'status' })).body, { ok: true, drive: true, folder: false });
  assert.equal((await w.call({ action: 'view', id: OLD })).status, 200);
  let r = await w.call({ action: 'upload', code: 'I001', data: b64(JPEG), mime: 'image/jpeg' });
  assert.deepEqual([r.status, r.body.code, r.body.message], [503, 'no_folder', MESSAGES.no_folder]);
  assert.match(r.body.message, /ยังไม่ได้ตั้งโฟลเดอร์เก็บรูป/);
  r = await w.call({ action: 'remove', code: 'I001' });   // unlink only: without the folder nothing is trashed
  assert.deepEqual([r.body.image, r.body.trashed, w.files[OLD].trashed], ['', false, undefined]);
  w = world({ secrets: {} });
  assert.deepEqual((await w.call({ action: 'status' })).body, { ok: true, drive: false, folder: false });
  for (const body of [{ action: 'view', id: OLD }, { action: 'upload', code: 'I001', data: b64(JPEG), mime: 'image/jpeg' }, { action: 'remove', code: 'I001' }]) assert.equal((await w.call(body)).body.code, 'no_drive');
  w = world({ secrets: { GOOGLE_DRIVE_CREDENTIALS: '{broken' } });
  assert.equal((await w.call({ action: 'view', id: OLD })).body.code, 'misconfigured');
  w = world({ secrets: { GOOGLE_DRIVE_CREDENTIALS: CREDS, PRICE_IMAGE_FOLDER_ID: 'not a folder!' } });
  assert.equal((await w.call({ action: 'upload', code: 'I001', data: b64(JPEG), mime: 'image/jpeg' })).body.code, 'misconfigured');
  assert.equal(priceFolderId((k) => ({ PRICE_IMAGE_FOLDER_ID: 'https://drive.test/drive/folders/' + FOLDER + '?usp=sharing' })[k]), FOLDER);
  assert.equal(priceFolderId((k) => ({ PRICE_IMAGE_FOLDER_ID: '  ' + FOLDER + ' ' })[k]), FOLDER);
  assert.equal(priceFolderId(() => undefined), null);
});

test('make_folder: an administrator lets the function create the folder for the secret', async () => {
  let w = world({ role: 'staff' });
  assert.equal((await w.call({ action: 'make_folder' })).body.code, 'not_allowed');
  assert.equal(w.made, 0);
  w = world({ role: 'admin', secrets: { GOOGLE_DRIVE_CREDENTIALS: CREDS, GOOGLE_DRIVE_ROOT_FOLDER_ID: 'ROOTfolderROOTfolderROOT01' } });
  const r = await w.call({ action: 'make_folder' });
  assert.deepEqual(r.body, { ok: true, folder_id: 'MADEfolderMADEfolderMADE01', name: FOLDER_NAME });
  assert.deepEqual(w.folder, { name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder', parents: ['ROOTfolderROOTfolderROOT01'] });
});

test('helpers and what leaves the function', async () => {
  assert.deepEqual([...decodePicture(b64(JPEG), 'image/jpeg')], [...JPEG]);
  assert.throws(() => decodePicture(b64(JPEG), 'image/gif'), /bad_image/);
  const body = new TextDecoder().decode(multipartBody({ name: 'รูป.jpg' }, Uint8Array.from([65, 66]), 'image/jpeg', 'B'));
  assert.equal(body, '--B\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"รูป.jpg"}\r\n--B\r\nContent-Type: image/jpeg\r\n\r\nAB\r\n--B--');
  // no token, secret or Google address in any answer
  const w = world();
  for (const b of [{ action: 'status' }, { action: 'upload', code: 'I001', data: b64(JPEG), mime: 'image/jpeg' }, { action: 'remove', code: 'I003' }, { action: 'view', id: 'x' }]) {
    const text = JSON.stringify((await w.call(b)).body);
    assert.ok(!/test-access|test-secret|test-refresh|googleapis/.test(text), text);
  }
  // erp-drive is used as it is: this function only imports from it
  const src = fs.readFileSync(new URL('../supabase/functions/erp-price-image/service.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ parseDriveConfig, createTokenProvider, rateGate \} from '\.\.\/erp-drive\/service\.js';/);
  assert.ok(!/anyone|permissions/.test(src));   // never shares a file
});
