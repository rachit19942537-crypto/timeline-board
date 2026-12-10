import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extractQuotation, uploadQuotation, quoteFileError, useAiTransport } from './ai-extract.js';

function file(name, type, bytes = 'abc') {
  const data = new TextEncoder().encode(bytes);
  return new File([data], name, { type });
}

function okFetch(payload, seen) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({
      method: init.method,
      action: body.action,
      mimeType: body.mimeType,
      filename: body.filename,
      hasData: typeof body.fileData === 'string' && body.fileData.length > 0,
      https: typeof url === 'string' && url.startsWith('https://'),
    });
    return { ok: true, json: async () => payload };
  };
}

test('a bad file never calls the endpoint', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { ok: true, json: async () => ({ ok: true, fields: {} }) }; };
  const big = file('a.pdf', 'application/pdf');
  Object.defineProperty(big, 'size', { value: 6 * 1024 * 1024 + 1 });
  await assert.rejects(extractQuotation(big, { fetchImpl }), /6 MB/);
  await assert.rejects(extractQuotation(file('a.txt', 'text/plain'), { fetchImpl }), /PDF/);
  await assert.rejects(extractQuotation(file('a.pdf', 'application/pdf', ''), { fetchImpl }), /ว่าง/);
  assert.equal(quoteFileError(null), 'ยังไม่ได้เลือกไฟล์');
  assert.equal(calls, 0);
});

test('extract and upload use the two actions and a stubbed response', async () => {
  const seen = [];
  const fields = {
    supplier: 'ร้านสมมติ',
    currency: 'THB',
    items: [{ name: 'ของสมมติ', qty: 1, unitPrice: 10, lineTotal: 10 }],
    shipping: 0,
    grandTotal: 10,
  };
  const fetchImpl = okFetch({ ok: true, fields }, seen);
  const got = await extractQuotation(file('quote.png', 'image/png'), { fetchImpl });
  assert.equal(got.supplier, 'ร้านสมมติ');
  assert.equal(seen[0].action, 'extract');
  assert.equal(seen[0].mimeType, 'image/png');
  assert.equal(seen[0].filename, 'quote.png');
  assert.equal(seen[0].hasData, true);
  assert.equal(seen[0].https, true);
  seen.length = 0;
  const stored = await uploadQuotation(file('quote.pdf', 'application/pdf'), {
    fetchImpl: okFetch({ ok: true, url: 'https://example.test/quote.pdf', name: 'quote.pdf' }, seen),
  });
  assert.equal(stored.url, 'https://example.test/quote.pdf');
  assert.equal(stored.name, 'quote.pdf');
  assert.equal(seen[0].action, 'uploadFile');
});

test('failed responses stay in Thai and do not use the network error text as a url', async () => {
  const pdf = file('q.pdf', 'application/pdf');
  await assert.rejects(extractQuotation(pdf, { fetchImpl: async () => ({ ok: true, json: async () => ({ ok: false, error: 'อ่านไม่ออก' }) }) }), /อ่านไม่ออก/);
  await assert.rejects(extractQuotation(pdf, { fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true }) }) }), /ไม่ได้ส่งข้อมูล/);
  await assert.rejects(extractQuotation(pdf, { fetchImpl: async () => { throw new Error('down'); } }), /เชื่อมต่อ AI ไม่ได้/);
  await assert.rejects(extractQuotation(pdf, { fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }), /อ่านเอกสารไม่สำเร็จ/);
  await assert.rejects(uploadQuotation(pdf, { fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, url: 'http://example.test/x' }) }) }), /แนบไฟล์ไม่สำเร็จ/);
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(extractQuotation(pdf, {
    signal: ctrl.signal,
    fetchImpl: (url, init) => new Promise((resolve, reject) => { init.signal.addEventListener('abort', () => reject(new Error('abort'))); }),
  }), /ยกเลิกแล้ว/);
  await assert.rejects(extractQuotation(pdf, {
    timeoutMs: 15,
    fetchImpl: (url, init) => new Promise((resolve, reject) => { init.signal.addEventListener('abort', () => reject(new Error('abort'))); }),
  }), /หมดเวลา/);
});

test('the endpoint is the cost page constant, stored once, and the cost page is not imported here', async () => {
  const [here, cost, screen] = await Promise.all([
    readFile(new URL('./ai-extract.js', import.meta.url), 'utf8'),
    readFile(new URL('../cost.html', import.meta.url), 'utf8'),
    readFile(new URL('./modules/quotation-purchase.js', import.meta.url), 'utf8'),
  ]);
  const fromCost = cost.match(/const AI_URL = '([^']+)';/);
  const fromHere = here.match(/const AI_ENDPOINT = '([^']+)';/);
  assert.equal(Boolean(fromCost && fromHere && fromCost[1] === fromHere[1] && fromHere[1].startsWith('https://')), true);
  assert.equal(here.split(fromHere[1]).length, 2);
  assert.equal(screen.includes(fromHere[1]), false);
  assert.doesNotMatch(here, /console\.(log|debug|info|warn)/);
  useAiTransport(null);
});
