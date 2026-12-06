import {createTokenProvider, parseDriveConfig} from '../erp-drive/service.js';

export const headers = ['ID','ชื่อบริษัท/ลูกค้า','ผู้ติดต่อ & เบอร์โทร','สินค้า/บริการที่ต้องการ','สเปก/รายละเอียดเพิ่มเติม','วันที่ต้องส่งใบเสนอราคา','ช่องทางส่งเอกสาร','จำนวนที่ต้องการ','งบประมาณที่ตั้งไว้','ปีงบประมาณ','หมายเหตุเพิ่มเติม','บริษัทที่เสนอราคา'];
const keys = ['id','customer','contact','product','spec','due','channel','qty','budget','fiscalYear','note','mode'];
const maxBytes = 2 * 1024 * 1024;

export function parseSheet(text) {
  text = text.replace(/^\uFEFF/, '');
  let row = [], field = '', quoted = false, closed = false, number = 1;
  const rows = [], first = new Map(), identities = new Set();
  function endRow() {
    row.push(field);
    if (number === 1) {
      if (row.length !== headers.length || row.some((v,i) => v !== headers[i])) throw Error('headers');
    } else if (row.some(v => v.trim())) {
      if (row.length !== keys.length) throw Error('format');
      const sheet = Object.fromEntries(keys.map((k,i) => [k,row[i]]));
      sheet.row = number;
      const base = sheet.id.trim() ? sheet.id : 'sheet-row:' + number;
      const duplicate = first.has(base);
      if (duplicate && (!sheet.id.trim() || !first.get(base).trim())) throw Error('identity');
      const key = duplicate ? base + ':sheet-row:' + number : base;
      if (identities.has(key)) throw Error('identity');
      if (!duplicate) first.set(base,sheet.id);
      identities.add(key);
      rows.push({key,sheet});
    }
    if (number > 10001) throw Error('limit');
    number++;
    row = []; field = ''; closed = false;
  }
  for (let i=0; i<text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i+1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === ',') { row.push(field); field = ''; closed = false; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i+1] === '\n') i++;
      endRow();
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (closed || c === '"') throw Error('format');
    else field += c;
  }
  if (quoted) throw Error('format');
  if (field || row.length || closed || number === 1) endRow();
  if (!rows.length) throw Error('drop');
  return rows;
}

const cachedToken = createTokenProvider();
export async function fetchSheet(env, signal, fetchImpl = fetch, tokenProvider = cachedToken) {
  const id = env('QUOTE_REQUEST_SHEET_ID'), tab = env('QUOTE_REQUEST_SHEET_TAB');
  const config = parseDriveConfig(k => k === 'GOOGLE_DRIVE_CREDENTIALS' ? env(k) : '');
  if (!config.configured || !/^[\w-]+$/.test(id || '') || !tab?.trim()) throw Error('config');
  const token = await tokenProvider(config,signal);
  const url = new URL('https://docs.google.com/spreadsheets/d/' + id + '/export');
  url.search = new URLSearchParams({format:'csv',sheet:tab}).toString();
  const response = await fetchImpl(url,{headers:{Authorization:'Bearer ' + token},signal});
  if (!response.ok) throw Error([401,403].includes(response.status) ? 'google_denied' : 'google_export');
  if (!/^text\/csv\b/i.test(response.headers.get('content-type') || '')) throw Error('google_export');
  if (Number(response.headers.get('content-length')) > maxBytes) throw Error('limit');
  const reader = response.body?.getReader();
  if (!reader) throw Error('google_export');
  let bytes = 0, text = '';
  const decoder = new TextDecoder('utf-8',{fatal:true});
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) { await reader.cancel(); throw Error('limit'); }
      text += decoder.decode(value,{stream:true});
    }
    return parseSheet(text + decoder.decode());
  } finally { reader.releaseLock(); }
}
