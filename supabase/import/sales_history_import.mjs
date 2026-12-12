#!/usr/bin/env node
// Offline import. Write generated SQL outside the repository (it contains the source records).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { partsDate } from '../../erp/sales-history-data.js';

const normalized = (s) => s?.replace(/\r\n?/g, '\n').trim() || null;
const vector = (v) =>
  Array.isArray(v) &&
  v.length === 32 &&
  v.every((s) => s === null || (typeof s === 'string' && !s.includes('\0')));
const decimalPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/;
function decimal(s) {
  if (s === null) return null;
  if (!decimalPattern.test(s)) throw Error('Invalid numeric field');
  return s; // PostgreSQL numeric parses this decimal string without JS rounding.
}
function integer(s) {
  if (s === null || !/^[+-]?\d+(?:\.0+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= -2147483648 && n <= 2147483647 ? n : null;
}
function dateFields(prefix, c, at, fallback) {
  const day = integer(c[at]),
    month = integer(c[at + 1]),
    rawYear = integer(c[at + 2]);
  const year = rawYear !== null && /^\d{2}(?:\.0+)?$/.test(c[at + 2]) ? 2500 + rawYear : rawYear;
  return {
    [prefix + '_day']: day,
    [prefix + '_month']: month,
    [prefix + '_year_be']: year,
    [prefix + '_date']: partsDate(day, month, year) || fallback,
  };
}
function excelDate(n) {
  if (n === null || n <= 0 || n === 60 || n > 2958465) return null;
  return new Date(Date.UTC(1899, 11, n < 60 ? 31 : 30) + n * 86400000).toISOString().slice(0, 10);
}
function record(c, source_row, legacy_key) {
  const serial = integer(c[26]),
    billSerial = serial !== null && serial >= 40000 && serial <= 50000;
  return {
    legacy_key,
    source_row,
    company_code: c[0],
    dept: c[1],
    office: c[2],
    job_no: c[3],
    item: c[4],
    brand: c[5],
    model: c[6],
    serial_no: c[7],
    qty: decimal(c[8]),
    contract_no: c[9] === '-' ? null : c[9],
    amount_before_vat: decimal(c[10]),
    vat: decimal(c[11]),
    amount_total: decimal(c[12]),
    wht: decimal(c[13]),
    amount_net: decimal(c[14]),
    ...dateFields('bill', c, 15, billSerial ? excelDate(serial) : null),
    ...dateFields('received', c, 18, excelDate(integer(c[27]))),
    status: c[21],
    channel: c[22],
    job_type: c[23],
    invoice_no: c[24] && decimalPattern.test(c[24]) && Number(c[24]) < 10 ? null : c[24],
    receipt_no: c[25]?.replace(/^([+-]?\d+)\.0+$/, '$1') ?? null,
    purchase_method: c[26] && !decimalPattern.test(c[26]) ? c[26] : null,
    days_to_pay: integer(c[28]),
    purchase_kind: c[31],
    intercompany: c[1]?.replace(/\s+/g, '') === 'ซื้อขายระหว่างกัน',
  };
}
export function readSheet(input) {
  if (!vector(input?.header) || !Array.isArray(input.rows)) throw Error('Invalid file structure');
  const rows = [],
    seen = new Map();
  const counts = { listed: input.rows.length, planned: 0, invalid: 0, skipped: 0 };
  for (const row of input.rows) {
    if (!vector(row?.c) || !Number.isSafeInteger(row.row) || row.row < 1 || row.row > 2147483647) {
      counts.invalid++;
      continue;
    }
    const cells = row.c.map(normalized);
    if (cells.every((v) => v === null)) {
      counts.skipped++;
      continue;
    }
    const hash = createHash('sha1').update(JSON.stringify(cells), 'utf8').digest('hex');
    const ordinal = (seen.get(hash) || 0) + 1;
    seen.set(hash, ordinal);
    try {
      rows.push(record(cells, row.row, hash + '#' + ordinal));
    } catch {
      counts.invalid++;
    }
  }
  counts.planned = rows.length;
  return { counts, rows };
}
export function toSql({ counts, rows }) {
  if (counts.invalid || !rows.length) throw Error('No complete import plan');
  const fields = Object.keys(rows[0]).join(', ');
  const payload = JSON.stringify(rows).replaceAll("'", "''");
  return `begin;
set local role service_role;
set local standard_conforming_strings = on;
with added as (
  insert into public.erp_sales_history (${fields})
  select ${fields} from jsonb_populate_recordset(null::public.erp_sales_history, '${payload}'::jsonb)
  on conflict (legacy_key) do nothing returning 1
)
select count(*) as inserted from added;
commit;
`;
}
function main(args) {
  const [file, mode, out] = args;
  if (
    !file ||
    !((mode === '--dry-run' && args.length === 2) || (mode === '--sql-out' && args.length === 3 && out))
  ) {
    console.error(
      'Usage: node supabase/import/sales_history_import.mjs input.json (--dry-run | --sql-out output.sql)',
    );
    return 2;
  }
  try {
    const sheet = readSheet(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
    console.log(JSON.stringify(sheet.counts));
    if (sheet.counts.invalid) return 1;
    if (mode === '--sql-out') writeFileSync(out, toSql(sheet), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    return 0;
  } catch {
    console.error('Check input layout and output path. SQL output must be a new file.');
    return 1;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2));
