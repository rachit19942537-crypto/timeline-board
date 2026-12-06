// ERP Survey — pictures of the price-breakdown catalog items, kept in Google Drive (edge function logic).
// Runs under the caller's Supabase JWT and checks the price menu right itself (erp_price_access / erp_price_write).
// Google credentials and tokens never reach the browser; the files stay private in Drive and are streamed to
// signed-in ERP users. Token and config code is the one of erp-drive (same secret GOOGLE_DRIVE_CREDENTIALS).
//
// POST JSON { action, … }:
//   view        { id }               → the picture bytes (application/octet-stream, X-ERP-File-Mime)   · read right
//   upload      { code, data, mime } → { ok, code, image }  data = base64 of a JPEG or PNG             · write right
//   remove      { code }             → { ok, code, image: '' }                                         · write right
//   status      {}                   → { ok, drive, folder }  (are the two secrets set)                · read right
//   make_folder {}                   → { ok, folder_id }  creates the folder for PRICE_IMAGE_FOLDER_ID · admin only
// erp_price_catalog.image holds the Drive file id. Only this function writes that column (service role), so a
// signed-in user cannot point an item at some other Drive file and read it through "view".

import { parseDriveConfig, createTokenProvider, rateGate } from '../erp-drive/service.js';

const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const FOLDER_NAME = 'ERP แตกราคา - รูปสินค้า';
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;     // the page shrinks a picture to 1000 px JPEG first (about 0.2 MB)
export const MAX_VIEW_BYTES = 12 * 1024 * 1024;      // pictures of the old site may be larger
const MAX_JSON_BYTES = Math.ceil(MAX_UPLOAD_BYTES * 4 / 3) + 4096;
const ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
const UPLOAD_MIME = { 'image/jpeg': 'jpg', 'image/png': 'png' };
const VIEW_MIME = /^image\/(jpeg|png|gif|webp|bmp|avif|heic|heif|tiff)$/i;   // no SVG: it can carry script

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'Content-Length, X-ERP-File-Mime',
  'Cache-Control': 'no-store',
};

const STATUS = {
  bad_request: 400, bad_image: 400, session_expired: 401, not_allowed: 403, not_found: 404, not_readable: 404,
  method: 405, too_large: 413, rate_limit: 429, no_drive: 503, no_folder: 503, misconfigured: 503,
  folder_inaccessible: 502, drive_auth_failed: 502, drive_quota: 507, drive_error: 502, read_failed: 502,
  write_failed: 502, timeout: 504,
};
/** What the page shows for each code (the function answers with the code and this text). */
export const MESSAGES = {
  bad_request: 'คำขอไม่ถูกต้อง',
  bad_image: 'ไฟล์นี้ไม่ใช่รูป JPG หรือ PNG ที่อ่านได้',
  session_expired: 'หมดเวลาเข้าระบบ กรุณาเข้าระบบใหม่',
  not_allowed: 'บัญชีนี้ไม่มีสิทธิ์แก้รูปในแตกราคา',
  not_found: 'ไม่พบรายการนี้',
  not_readable: 'เปิดรูปนี้จาก Google Drive ไม่ได้ (ไฟล์ถูกลบ หรือบัญชี Drive ของระบบไม่มีสิทธิ์อ่านไฟล์นี้)',
  method: 'คำขอไม่ถูกต้อง',
  too_large: 'รูปใหญ่เกินไป',
  rate_limit: 'เรียกใช้ถี่เกินไป รอสักครู่แล้วลองใหม่',
  no_drive: 'ระบบยังไม่ได้เชื่อมต่อ Google Drive แจ้งผู้ดูแลระบบให้ตั้งค่าก่อน',
  no_folder: 'ยังไม่ได้ตั้งโฟลเดอร์เก็บรูปใน Google Drive (PRICE_IMAGE_FOLDER_ID) แจ้งผู้ดูแลระบบให้ตั้งค่าก่อน จึงยังเพิ่มรูปไม่ได้',
  misconfigured: 'การตั้งค่า Google Drive ของระบบไม่ถูกต้อง แจ้งผู้ดูแลระบบ',
  folder_inaccessible: 'บัญชี Drive ของระบบเข้าโฟลเดอร์เก็บรูปไม่ได้ แจ้งผู้ดูแลระบบให้ตรวจโฟลเดอร์',
  drive_auth_failed: 'Google Drive ไม่รับการเข้าใช้ของระบบ แจ้งผู้ดูแลระบบให้เชื่อมต่อใหม่',
  drive_quota: 'พื้นที่ Google Drive เต็ม',
  drive_error: 'Google Drive ตอบกลับผิดพลาด ลองใหม่อีกครั้ง',
  read_failed: 'อ่านข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง',
  write_failed: 'อัปโหลดรูปแล้วแต่บันทึกลงรายการไม่สำเร็จ ลองใหม่อีกครั้ง',
  timeout: 'ใช้เวลานานเกินไป ลองใหม่อีกครั้ง',
};
const KNOWN = new Set(Object.keys(STATUS));
const json = (data, status = 200) => Response.json(data, { status, headers: CORS });
const fail = (code) => json({ ok: false, code, message: MESSAGES[code] }, STATUS[code]);

/** PRICE_IMAGE_FOLDER_ID: a folder id or a Drive folder address; null when the secret is not set. */
export function priceFolderId(env) {
  const raw = String(env('PRICE_IMAGE_FOLDER_ID') ?? '').trim();
  if (!raw) return null;
  const m = raw.match(/\/folders\/([A-Za-z0-9_-]{10,})/) || raw.match(/[?&]id=([A-Za-z0-9_-]{10,})/) || raw.match(/^([A-Za-z0-9_-]{10,})$/);
  if (!m) throw Error('misconfigured');
  return m[1];
}

/** base64 → bytes, checked to be a JPEG or a PNG by its first bytes. */
export function decodePicture(data, mime) {
  if (typeof data !== 'string' || !UPLOAD_MIME[mime]) throw Error('bad_image');
  const clean = data.replace(/\s+/g, '');
  if (!clean || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) throw Error('bad_image');
  if (clean.length * 3 / 4 > MAX_UPLOAD_BYTES + 3) throw Error('too_large');
  let bytes;
  try { bytes = Uint8Array.from(atob(clean), (c) => c.charCodeAt(0)); } catch { throw Error('bad_image'); }
  if (bytes.length > MAX_UPLOAD_BYTES) throw Error('too_large');
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if ((mime === 'image/jpeg' && !jpeg) || (mime === 'image/png' && !png)) throw Error('bad_image');
  return bytes;
}

/** The body of a Drive multipart upload: JSON metadata + the file bytes. */
export function multipartBody(metadata, bytes, mime, boundary) {
  const enc = new TextEncoder();
  const head = enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = enc.encode(`\r\n--${boundary}--`);
  const out = new Uint8Array(head.length + bytes.length + tail.length);
  out.set(head, 0); out.set(bytes, head.length); out.set(tail, head.length + bytes.length);
  return out;
}

async function readJson(req) {
  const length = Number(req.headers.get('content-length') || 0);
  if (length > MAX_JSON_BYTES) throw Error('too_large');
  let text;
  try { text = await req.text(); } catch { throw Error('bad_request'); }
  if (text.length > MAX_JSON_BYTES) throw Error('too_large');
  let body;
  try { body = JSON.parse(text); } catch { throw Error('bad_request'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('bad_request');
  return body;
}

export function handler({ client, writeClient, env, fetchImpl = fetch, gate = rateGate(Date.now, 600),
  tokenProvider = createTokenProvider({ fetchImpl }), timeout = 45_000, clock = Date.now }) {
  const drive = async (url, { method = 'GET', token, body, headers = {}, signal }) => {
    const res = await fetchImpl(url, { method, headers: { Authorization: `Bearer ${token}`, ...headers }, body, signal });
    if (res.status === 401) throw Error('drive_auth_failed');
    return res;
  };
  const driveJson = async (url, opts) => {
    const res = await drive(url, opts.json !== undefined
      ? { ...opts, body: JSON.stringify(opts.json), headers: { 'Content-Type': 'application/json; charset=UTF-8' } } : opts);
    let data = null;
    try { data = await res.json(); } catch { /* no JSON body */ }
    const reason = data?.error?.errors?.[0]?.reason || '';
    if (reason === 'storageQuotaExceeded') throw Error('drive_quota');
    return { ok: res.ok, status: res.status, data };
  };
  // An old picture goes to the Drive trash (30 days to restore) only when it lives in the price folder; a file
  // anywhere else is left alone and merely no longer linked. A failure here never fails the user's action.
  const trashOld = async (id, folder, token, signal) => {
    if (!id || !folder || !ID_RE.test(id)) return false;
    try {
      const meta = await driveJson(`${DRIVE_FILES_URL}/${encodeURIComponent(id)}?fields=id,parents,trashed`, { token, signal });
      if (!meta.ok || meta.data?.trashed || !Array.isArray(meta.data?.parents) || !meta.data.parents.includes(folder)) return false;
      const done = await driveJson(`${DRIVE_FILES_URL}/${encodeURIComponent(id)}?fields=id,trashed`, { method: 'PATCH', token, signal, json: { trashed: true } });
      return done.ok;
    } catch { return false; }
  };

  return async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method !== 'POST') return fail('method');
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, timeout);
    req.signal?.addEventListener('abort', abort, { once: true });
    const signal = controller.signal;
    try {
      const auth = req.headers.get('authorization');
      if (!/^Bearer [^\s,]+$/i.test(auth || '')) throw Error('session_expired');
      const db = client(auth, signal);
      const { data: identity, error: authError } = await db.auth.getUser(auth.slice(7));
      if (authError || !identity?.user?.id) throw Error('session_expired');

      const body = await readJson(req);
      const action = String(body.action || '');
      if (!['view', 'upload', 'remove', 'status', 'make_folder'].includes(action)) throw Error('bad_request');

      // the same rule as the row policies of the tables (migration 0024)
      const right = async (fn) => { const { data, error } = await db.rpc(fn); if (error) throw Error('read_failed'); return data === true; };
      if (!(await right('erp_price_access'))) throw Error('not_allowed');
      const writing = action === 'upload' || action === 'remove';
      if (writing && !(await right('erp_price_write'))) throw Error('not_allowed');
      if (!gate(identity.user.id)) throw Error('rate_limit');

      const config = parseDriveConfig(env);
      if (action === 'status') {
        let folder = false;
        try { folder = Boolean(priceFolderId(env)); } catch { folder = false; }
        return json({ ok: true, drive: config.configured, folder });
      }
      if (!config.configured) throw Error('no_drive');

      if (action === 'make_folder') {
        const { data: me, error } = await db.from('erp_users').select('role,active').eq('auth_user_id', identity.user.id).maybeSingle();
        if (error) throw Error('read_failed');
        if (!me?.active || me.role !== 'admin') throw Error('not_allowed');
        const token = await tokenProvider(config, signal);
        const made = await driveJson(`${DRIVE_FILES_URL}?fields=id,name`, { method: 'POST', token, signal,
          json: { name: FOLDER_NAME, mimeType: FOLDER_MIME, ...(config.rootFolderId ? { parents: [config.rootFolderId] } : {}) } });
        if (!made.ok || !made.data?.id) throw Error(made.status === 404 ? 'folder_inaccessible' : 'drive_error');
        return json({ ok: true, folder_id: made.data.id, name: FOLDER_NAME });
      }

      if (action === 'view') {
        const id = String(body.id || '');
        if (!ID_RE.test(id)) throw Error('bad_request');
        // only a file that an item of the catalog points at (read under the caller's rights)
        const { data: rows, error } = await db.from('erp_price_catalog').select('code').eq('image', id).is('deleted_at', null).limit(1);
        if (error) throw Error('read_failed');
        if (!rows?.length) throw Error('not_found');
        const token = await tokenProvider(config, signal);
        const res = await drive(`${DRIVE_FILES_URL}/${encodeURIComponent(id)}?alt=media`, { token, signal });
        if (!res.ok || !res.body) { try { await res.body?.cancel(); } catch { /* closed */ } throw Error(res.status === 404 || res.status === 403 ? 'not_readable' : 'drive_error'); }
        const mime = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        const size = Number(res.headers.get('content-length') || 0);
        if (!VIEW_MIME.test(mime) || size > MAX_VIEW_BYTES) { try { await res.body.cancel(); } catch { /* closed */ } throw Error(size > MAX_VIEW_BYTES ? 'too_large' : 'not_readable'); }
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length > MAX_VIEW_BYTES) throw Error('too_large');
        return new Response(bytes, { status: 200, headers: { ...CORS, 'Content-Type': 'application/octet-stream',
          'Content-Length': String(bytes.length), 'X-ERP-File-Mime': mime, 'X-Content-Type-Options': 'nosniff' } });
      }

      // ---- upload / remove
      const code = String(body.code || '').trim();
      if (!code || code.length > 80) throw Error('bad_request');
      const { data: item, error: itemError } = await db.from('erp_price_catalog').select('code,name,image').eq('code', code).is('deleted_at', null).maybeSingle();
      if (itemError) throw Error('read_failed');
      if (!item) throw Error('not_found');
      const oldImage = String(item.image || '');
      const writer = writeClient(signal);
      const link = async (image) => {
        const { data, error } = await writer.from('erp_price_catalog').update({ image }).eq('code', code).select('code');
        if (error || !data?.length) throw Error('write_failed');
      };
      const note = async (what) => { try { await db.rpc('erp_price_note', { p_action: what, p_table: 'Catalog', p_ref: code, p_detail: 'รูป' }); } catch { /* history is an extra */ } };
      let folder = null;
      try { folder = priceFolderId(env); } catch (e) { if (action === 'upload') throw e; }

      if (action === 'remove') {
        if (!oldImage) return json({ ok: true, code, image: '' });
        await link('');
        let trashed = false;
        try { trashed = await trashOld(oldImage, folder, await tokenProvider(config, signal), signal); } catch { /* unlinked is enough */ }
        await note('image-remove');
        return json({ ok: true, code, image: '', trashed });
      }

      if (!folder) throw Error('no_folder');
      const mime = String(body.mime || 'image/jpeg').toLowerCase();
      const bytes = decodePicture(body.data, mime);
      const token = await tokenProvider(config, signal);
      const boundary = 'erp' + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
      const safeCode = code.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40);
      const metadata = { name: `${safeCode}-${new Date(clock()).toISOString().replace(/[-:T]/g, '').slice(0, 14)}.${UPLOAD_MIME[mime]}`,
        parents: [folder], appProperties: { erpPriceCode: code.slice(0, 80) }, description: String(item.name || '').slice(0, 200) };
      const made = await driveJson(`${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id`, { method: 'POST', token, signal,
        body: multipartBody(metadata, bytes, mime, boundary), headers: { 'Content-Type': `multipart/related; boundary=${boundary}` } });
      if (!made.ok || !ID_RE.test(String(made.data?.id || ''))) throw Error(made.status === 404 || made.status === 403 ? 'folder_inaccessible' : 'drive_error');
      try { await link(made.data.id); } catch (e) {
        // the item does not point at the new file: do not leave it behind in the folder
        try { await driveJson(`${DRIVE_FILES_URL}/${encodeURIComponent(made.data.id)}?fields=id`, { method: 'PATCH', token, signal, json: { trashed: true } }); } catch { /* stays in the folder */ }
        throw e;
      }
      const trashed = oldImage && oldImage !== made.data.id ? await trashOld(oldImage, folder, token, signal) : false;
      await note('image');
      return json({ ok: true, code, image: made.data.id, trashed });
    } catch (e) {
      if (signal.aborted) return fail('timeout');
      return fail(KNOWN.has(e?.message) ? e.message : 'drive_error');
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', abort);
    }
  };
}
