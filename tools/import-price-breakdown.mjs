// Old price-breakdown workbook ("ระบบแตกราคา", Google Sheets) → erp_price_* tables (migrations 0024 + 0026; see docs/price-breakdown.md).
//   node tools/import-price-breakdown.mjs workbook.json [out.sql] [--images=file] [--dry-run]
// workbook.json = { "Contracts": [[header…], [row…], …], "Items": …, "Serials": …, "Catalog": …, "Lists": …, "Log": … }
//   every cell is a string or a number; numbers may carry commas or be blank; the sheets Log and Users are optional
//   (Log is kept as read-only history, Users is never imported: the ERP has its own accounts).
// out.sql (default price-breakdown-import.sql) is one transaction that is safe to run again: rows are matched by their
//   old id, lines and serials of an imported job that are no longer in the workbook are removed, and an item that
//   already has a picture in the ERP keeps it. Run it before staff start to work in the ERP: a later run puts the
//   sheet values back.
// Pictures: the Catalog sheet holds the Google Drive file id of each picture and that id is imported as it is
//   (erp_price_catalog.image); the files stay where they are in Drive, nothing is copied.
// --images=file (optional report): "code <TAB> Drive file id" of every catalog item with a picture, to check that the
//   ERP's Google account can open each file.
// Never commit the workbook, the SQL or the picture list: they hold real customer data.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TABLES, cleanNumber, stampToIso, isDriveId } from '../erp/price-data.js';

const ID_SHAPE = { Contracts: /^C[0-9]{4,}$/, Items: /^IT[0-9]{5,}$/, Serials: /^SN[0-9]{5,}$/ };
const LOG_COLUMNS = ['ts', 'user', 'action', 'table', 'ref', 'detail'];

/** A sheet as objects keyed by the header row; cells are trimmed strings ('' when blank). Blank rows are dropped. */
export function sheetRows(workbook, name) {
  const sheet = workbook?.[name];
  if (sheet == null) return null;
  if (!Array.isArray(sheet) || !sheet.length || !Array.isArray(sheet[0])) throw new Error(`sheet ${name}: expected rows with a header row`);
  const header = sheet[0].map((h) => String(h ?? '').trim());
  const out = [];
  sheet.slice(1).forEach((cells, index) => {
    if (!Array.isArray(cells)) throw new Error(`sheet ${name} row ${index + 2}: not a row`);
    const row = { _row: index + 2 };
    let any = false;
    header.forEach((key, i) => {
      if (!key) return;
      const v = cells[i];
      if (v !== null && v !== undefined && typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') throw new Error(`sheet ${name} row ${index + 2} column ${key}: unexpected value`);
      const s = v === null || v === undefined ? '' : String(v).trim();
      if (s.includes('\0')) throw new Error(`sheet ${name} row ${index + 2} column ${key}: invalid text`);
      row[key] = s;
      if (s !== '') any = true;
    });
    if (any) out.push(row);
  });
  return out;
}

/** The Drive file id of a picture cell: a bare id or a Drive address; '' when the cell holds something else. */
export function driveId(cell) {
  const s = String(cell ?? '').trim();
  if (!s) return '';
  if (/^[A-Za-z0-9_-]{20,}$/.test(s)) return s;
  const m = s.match(/[?&]id=([A-Za-z0-9_-]{20,})/) || s.match(/\/d\/([A-Za-z0-9_-]{20,})/);
  return m ? m[1] : '';
}

const lit = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
const sum = (rows, key) => Math.round(rows.reduce((t, r) => t + (r[key] ?? 0), 0) * 100) / 100;

function upsert(table, columns, rows, conflict, update = columns.filter((c) => !conflict.includes(c)), casts = {}, setExtra = []) {
  if (!rows.length) return `-- ${table}: no rows\n`;
  const values = rows.map((r) => '  (' + columns.map((c) => lit(r[c]) + (casts[c] && r[c] !== null && r[c] !== undefined ? '::' + casts[c] : '')).join(', ') + ')').join(',\n');
  const sets = update.map((c) => `${c} = excluded.${c}`).concat(setExtra);
  const set = sets.length ? 'do update set ' + sets.join(', ') : 'do nothing';
  return `insert into public.${table} (${columns.join(', ')}) values\n${values}\non conflict (${conflict.join(', ')}) ${set};\n`;
}

/**
 * workbook → { sql, images: [{ code, driveId }], report: { counts, sums, skipped: [text…] } }
 * Throws when a sheet is missing or an id does not have the shape the tables accept.
 */
export function buildImport(workbook) {
  const skipped = [];
  const need = (name) => { const rows = sheetRows(workbook, name); if (!rows) throw new Error('sheet missing: ' + name); return rows; };
  const dbRow = (name, row) => {   // sheet row → database columns (text '' when blank, numbers null when blank)
    const def = TABLES[name], out = {};
    for (const key of def.text) out[def.rename?.[key] || key] = row[key] ?? '';
    for (const key of def.number) {
      const n = cleanNumber(row[key] ?? '');
      if (n === null && (row[key] ?? '') !== '') skipped.push(`${name} row ${row._row}: ${key} is not a number, stored blank`);
      out[def.rename?.[key] || key] = n;
    }
    return out;
  };
  const unique = (name, rows, keyOf) => {
    const seen = new Set();
    return rows.filter((r) => {
      const k = keyOf(r);
      if (seen.has(k)) { skipped.push(`${name} row ${r._row}: second row with the same key, skipped`); return false; }
      seen.add(k); return true;
    });
  };
  const shaped = (name, rows) => {
    const bad = rows.filter((r) => !ID_SHAPE[name].test(r.id));
    if (bad.length) throw new Error(`${name}: ${bad.length} id(s) do not look like ${ID_SHAPE[name]} (rows ${bad.slice(0, 8).map((r) => r._row).join(', ')})`);
    return rows;
  };

  // ---- jobs
  const contractRows = shaped('Contracts', unique('Contracts', need('Contracts').filter((r) => r.id || (skipped.push(`Contracts row ${r._row}: no id, skipped`), false)), (r) => r.id));
  const contracts = contractRows.map((r) => ({ ...dbRow('Contracts', r), created_at: stampToIso(r.created_at) || null,
    updated_at: stampToIso(r.updated_at) || stampToIso(r.created_at) || null, updated_by: r.updated_by ?? '' }));
  const jobIds = new Set(contracts.map((c) => c.id));

  // ---- lines and serials of the jobs
  const children = (name) => shaped(name, unique(name, need(name).filter((r) => {
    if (!r.id) { skipped.push(`${name} row ${r._row}: no id, skipped`); return false; }
    if (!jobIds.has(r.contract_id)) { skipped.push(`${name} row ${r._row}: job ${r.contract_id || '(blank)'} is not in Contracts, skipped`); return false; }
    return true;
  }), (r) => r.id)).map((r) => { const out = dbRow(name, r); out.seq = Number.isFinite(out.seq) ? Math.trunc(out.seq) : 0; return out; });
  const items = children('Items'), serials = children('Serials');

  // ---- catalog; the picture is the Drive file id of the sheet
  const images = [];
  const catalog = unique('Catalog', need('Catalog').filter((r) => r.code || (skipped.push(`Catalog row ${r._row}: no code, skipped`), false)), (r) => r.code).map((r) => {
    const out = dbRow('Catalog', r);
    out.active = !['N', 'NO', 'FALSE', '0'].includes(String(r.active ?? '').toUpperCase());
    const id = driveId(r.image);
    if (id && isDriveId(id)) images.push({ code: r.code, driveId: id });
    else if (r.image) skipped.push(`Catalog row ${r._row}: picture cell is no Drive file id, imported without a picture`);
    out.image = id && isDriveId(id) ? id : '';
    return out;
  });

  // ---- lists
  const lists = unique('Lists', need('Lists').filter((r) => (r.type && r.value) || (skipped.push(`Lists row ${r._row}: no type or value, skipped`), false)),
    (r) => r.type + '\u0001' + r.value).map((r) => { const out = dbRow('Lists', r); out.sort = out.sort ?? 0; return out; });

  // ---- history of the old site (optional)
  const log = (sheetRows(workbook, 'Log') || []).map((r) => ({ sheet_row: r._row, ts: stampToIso(r.ts) || null, user_name: r.user ?? '', action: r.action ?? '',
    table_name: r.table ?? '', ref: r.ref ?? '', detail: r.detail ?? '' }));
  const undated = log.filter((r) => !r.ts).length;
  if (undated) skipped.push(`Log: ${undated} row(s) without a readable time, stored with the time of the import`);

  const cols = (name, extra = []) => [...TABLES[name].text, ...TABLES[name].number].map((k) => TABLES[name].rename?.[k] || k).concat(extra);
  const keep = (table, ids) => (jobIds.size
    ? `delete from public.${table} where contract_id in (${[...jobIds].map(lit).join(', ')})${ids.length ? `\n  and id not in (${ids.map(lit).join(', ')})` : ''};\n`
    : '');
  const stamps = { created_at: 'timestamptz', updated_at: 'timestamptz', ts: 'timestamptz' };
  // a job without a readable time keeps the time the table gives it
  const withTime = contracts.filter((c) => c.created_at && c.updated_at), noTime = contracts.filter((c) => !(c.created_at && c.updated_at));
  const sql = [
    '-- Price breakdown import (tools/import-price-breakdown.mjs). Run after migration 0024; safe to run again.',
    '-- Holds real customer data: do not commit this file.',
    'begin;',
    upsert('erp_price_contracts', cols('Contracts', ['created_at', 'updated_at', 'updated_by']), withTime, ['id'], undefined, stamps),
    upsert('erp_price_contracts', cols('Contracts', ['updated_by']), noTime, ['id']),
    keep('erp_price_items', items.map((r) => r.id)),
    upsert('erp_price_items', cols('Items'), items, ['id']),
    keep('erp_price_serials', serials.map((r) => r.id)),
    upsert('erp_price_serials', cols('Serials'), serials, ['id']),
    // an item that already has a picture in the ERP keeps it (it may have been replaced there)
    upsert('erp_price_catalog', cols('Catalog', ['active']), catalog, ['code'], cols('Catalog', ['active']).filter((c) => c !== 'code' && c !== 'image'), {},
      ["image = case when erp_price_catalog.image = '' then excluded.image else erp_price_catalog.image end"]),
    upsert('erp_price_lists', cols('Lists'), lists, ['type', 'value']),
    upsert('erp_price_log', ['sheet_row', 'ts', 'user_name', 'action', 'table_name', 'ref', 'detail'], log.filter((r) => r.ts), ['sheet_row'], [], stamps),
    upsert('erp_price_log', ['sheet_row', 'user_name', 'action', 'table_name', 'ref', 'detail'], log.filter((r) => !r.ts), ['sheet_row'], []),
    'commit;',
    '',
  ].filter((part) => part !== '').join('\n') + '\n';

  return {
    sql, images,
    report: {
      counts: { Contracts: contracts.length, Items: items.length, Serials: serials.length, Catalog: catalog.length, Lists: lists.length, Log: log.length, pictures: images.length },
      sums: { budget_total: sum(contracts, 'budget_total'), sale_total: sum(contracts, 'sale_total'), price_total: sum(items, 'price_total') },
      skipped,
    },
  };
}

/** The lines the importer prints, for comparing with the source. */
export function reportText(report) {
  const money = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return [
    'rows     ' + Object.entries(report.counts).map(([k, v]) => `${k} ${v}`).join(' · '),
    'sums     Contracts.budget_total ' + money(report.sums.budget_total) + ' · Contracts.sale_total ' + money(report.sums.sale_total) + ' · Items.price_total ' + money(report.sums.price_total),
    'skipped  ' + (report.skipped.length ? report.skipped.length + '\n  ' + report.skipped.join('\n  ') : 'nothing'),
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2), files = args.filter((a) => !a.startsWith('--'));
  const flag = (name) => args.find((a) => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=');
  if (!files[0]) { console.error('usage: node tools/import-price-breakdown.mjs workbook.json [out.sql] [--images=file] [--dry-run]'); process.exit(2); }
  const out = files[1] || 'price-breakdown-import.sql', imagesFile = flag('images');
  let result;
  try { result = buildImport(JSON.parse(fs.readFileSync(files[0], 'utf8').replace(/^﻿/, ''))); } catch (e) { console.error('import stopped: ' + e.message); process.exit(1); }
  console.log(reportText(result.report));
  if (args.includes('--dry-run')) console.log('dry run: nothing written');
  else {
    fs.writeFileSync(out, result.sql);
    if (imagesFile) fs.writeFileSync(imagesFile, result.images.map((i) => i.code + '\t' + i.driveId).join('\n') + (result.images.length ? '\n' : ''));
    console.log(`written  ${out}${imagesFile ? ' · ' + imagesFile : ''} (${result.images.length} pictures keep their Drive file id)`);
  }
}
