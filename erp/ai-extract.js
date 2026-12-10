// Supplier-quotation AI. Same endpoint and actions as the cost page (AI_URL there).
// The key stays in that Apps Script. Do not log this endpoint, the file body, or the response URL.

const AI_ENDPOINT = 'https://script.google.com/macros/s/AKfycbxWmW8WAZlJU8ocT69rdmhSjP0xwK6nR6j87ns1SAz0iRcZKpJcHKA-Ors2lAxuTdFa/exec';
const TIMEOUT_MS = 90_000;
export const MAX_QUOTE_BYTES = 6 * 1024 * 1024;

const ACCEPT = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'image/bmp']);

let transport = null;

/** Tests and the local browser check pass a fake fetch here. The page leaves this unset. */
export function useAiTransport(fn) {
  transport = typeof fn === 'function' ? fn : null;
}

export function quoteFileError(file) {
  if (!file) return 'ยังไม่ได้เลือกไฟล์';
  const name = String(file.name || '');
  const type = String(file.type || '').toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  const typed = ACCEPT.has(type) || (!type && ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext));
  if (!typed) return 'รองรับเฉพาะรูปภาพหรือไฟล์ PDF';
  if (Number(file.size) > MAX_QUOTE_BYTES) return 'ไฟล์ใหญ่เกิน 6 MB อ่านไม่ได้';
  if (Number(file.size) === 0) return 'ไฟล์ว่าง';
  return '';
}

async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(bin);
}

function mimeOf(file) {
  if (file.type) return file.type;
  return String(file.name || '').toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png';
}

async function post(action, file, { signal, fetchImpl, timeoutMs = TIMEOUT_MS } = {}) {
  const problem = quoteFileError(file);
  if (problem) throw new Error(problem);
  if (!AI_ENDPOINT || AI_ENDPOINT.includes('__AI_ENDPOINT__')) throw new Error('ยังไม่ได้ตั้งค่า AI');
  const fetchFn = fetchImpl || transport || globalThis.fetch;
  if (typeof fetchFn !== 'function') throw new Error('เชื่อมต่อ AI ไม่ได้ ลองใหม่อีกครั้ง');
  const fileData = await fileToBase64(file);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  if (ctrl.signal.aborted) {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
    throw new Error(signal?.aborted ? 'ยกเลิกแล้ว' : 'หมดเวลารอคำตอบจาก AI ลองใหม่อีกครั้ง');
  }
  try {
    let res;
    try {
      res = await fetchFn(AI_ENDPOINT, {
        method: 'POST',
        body: JSON.stringify({
          action,
          mimeType: mimeOf(file),
          filename: file.name || 'quotation',
          fileData,
        }),
        signal: ctrl.signal,
      });
    } catch {
      if (signal?.aborted) throw new Error('ยกเลิกแล้ว');
      if (ctrl.signal.aborted) throw new Error('หมดเวลารอคำตอบจาก AI ลองใหม่อีกครั้ง');
      throw new Error('เชื่อมต่อ AI ไม่ได้ ลองใหม่อีกครั้ง');
    }
    if (!res || !res.ok) throw new Error(action === 'uploadFile' ? 'แนบไฟล์ไม่สำเร็จ' : 'อ่านเอกสารไม่สำเร็จ');
    let body;
    try {
      body = await res.json();
    } catch {
      throw new Error('AI ตอบกลับมาในรูปแบบที่อ่านไม่ได้');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('AI ตอบกลับมาในรูปแบบที่อ่านไม่ได้');
    if (body.ok === false) {
      const err = typeof body.error === 'string' ? body.error.trim().slice(0, 180) : '';
      throw new Error(err || (action === 'uploadFile' ? 'แนบไฟล์ไม่สำเร็จ' : 'อ่านเอกสารไม่สำเร็จ'));
    }
    if (body.ok !== true) throw new Error('AI ตอบกลับมาในรูปแบบที่อ่านไม่ได้');
    return body;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/** fields: supplier, currency, items, goodsSubtotal, shipping, grandTotal. */
export async function extractQuotation(file, opts) {
  const body = await post('extract', file, opts);
  if (!body.fields || typeof body.fields !== 'object' || Array.isArray(body.fields)) throw new Error('AI ไม่ได้ส่งข้อมูลที่อ่านได้');
  return body.fields;
}

/** { url, name } from the same uploadFile action as the cost page. */
export async function uploadQuotation(file, opts) {
  const body = await post('uploadFile', file, opts);
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!url.startsWith('https://') || url.length > 2000) throw new Error('แนบไฟล์ไม่สำเร็จ');
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 240) : String(file.name || 'ใบเสนอราคา').slice(0, 240);
  return { url, name };
}
