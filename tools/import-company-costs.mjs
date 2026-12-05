// Local only. This command never connects to a database.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { parseCSV } from '../erp/guarantee-rules.js';

export const sheets =
  'salary training tax accounting petty-cash transport shipping flights utilities ai subscriptions donations'.split(
    ' ',
  );
const clean = (s) => String(s ?? '').trim();
const key = (parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const en = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const th = 'มค กพ มีค เมย พค มิย กค สค กย ตค พย ธค'.split(' ');
export function normalMonth(value) {
  const s = clean(value).toLowerCase();
  const n = /^(\d{1,2})(?:-[a-z]+)?$/.exec(s);
  const month = n ? Number(n[1]) : 1 + Math.max(en.indexOf(s.slice(0, 3)), th.indexOf(s.replaceAll('.', '')));
  return month >= 1 && month <= 12 ? month : null;
}
export function normalYear(value) {
  if (!/^\d{2}(?:\d{2})?(?:\.0+)?$/.test(clean(value))) return null;
  let y = Number(value);
  if (y < 100) y += 2500;
  if (y >= 1900 && y <= 2256) y += 543;
  return y >= 2400 && y <= 2799 ? y : null;
}
export function satang(value) {
  const s = clean(value);
  if (!/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(s)) return null;
  const [major, minor = ''] = s.replace(/[,+-]/g, '').split('.');
  const n = Number(major) * 100 + Number(minor.padEnd(2, '0'));
  if (!Number.isSafeInteger(n)) throw Error('Amount beyond safe satang precision');
  return s.startsWith('-') ? -n : n;
}
const quote = (v) => (v == null ? 'null' : "'" + String(v).replaceAll("'", "''") + "'");
const baht = (n) =>
  n === null
    ? null
    : (n < 0 ? '-' : '') + BigInt(Math.abs(n)) / 100n + '.' + String(Math.abs(n) % 100).padStart(2, '0');
function sum(a, b) {
  if (!Number.isSafeInteger(a + b)) throw Error('Aggregate beyond safe satang precision');
  return a + b;
}

export function prepare(folder) {
  const entries = new Map(),
    donations = new Map(),
    reference = [];
  const report = { sheets: {}, totals: {}, warnings: [] };
  for (const category of sheets) {
    const names = [category + '.csv', category + '-masked.csv'].filter((n) =>
      fs.existsSync(path.join(folder, n)),
    );
    if (names.length !== 1) throw Error('Expected one CSV for ' + category);
    const [rawHeader, ...rows] = parseCSV(fs.readFileSync(path.join(folder, names[0]), 'utf8'));
    const head = rawHeader.map(clean);
    const summary = (report.sheets[category] = {
      rows_read: rows.length,
      rows_imported: 0,
      rows_skipped: 0,
      skipped: [],
      normalised: {},
      blank_amount_cells: 0,
      merged_cells: 0,
    });
    const normalised = (field) => {
      summary.normalised[field] = (summary.normalised[field] || 0) + 1;
    };
    const warn = (n, message) => report.warnings.push({ category, row: n, message });
    const skip = (n, reason) => {
      summary.rows_skipped++;
      summary.skipped.push({ row: n, reason });
    };
    const wide = ['ai', 'subscriptions'].includes(category);
    const at = head.findIndex((h) => /total|จำนวน|ยอดที่ใช้/i.test(h));
    if (
      !/^(ปี|years?|ภงด)$/i.test(head[0]) ||
      (category === 'donations'
        ? !head.slice(0, 6).join('|').includes('บริษัท|ประมาณการ|บริจาคทั่วไป|การศึกษาและกีฬา|คงเหลือ')
        : !/^(company|บริษัท)$/i.test(head[2]) || (!wide && at < 3))
    )
      throw Error('Unexpected columns in ' + names[0]);
    rows.forEach((r, i) => {
      const n = i + 2,
        year = normalYear(r[0]),
        companyIndex = category === 'donations' ? 1 : 2;
      const company = clean(r[companyIndex]).toUpperCase();
      if (r[companyIndex] && r[companyIndex] !== company) normalised('company');
      if (year && /\.0+$/.test(clean(r[0]))) normalised('decimal_year');
      if (category === 'donations' && r.slice(12).some((c) => clean(c))) {
        reference.push({
          source_key: 'donation-reference:' + n,
          source_row: n,
          cells: JSON.stringify(r.slice(12)),
        });
      }
      if (!year || !company)
        return skip(
          n,
          category === 'donations' && r.slice(12).some((c) => clean(c))
            ? 'side table only; retained separately'
            : 'missing or invalid year/company',
        );
      if (category === 'donations') {
        const amounts = r.slice(2, 6).map(satang);
        while (amounts.length < 4) amounts.push(null);
        const [estimate, general, education, remaining] = amounts;
        amounts.forEach((v, j) => {
          if (v === null && clean(r[j + 2]))
            warn(n, 'invalid ' + head[j + 2] + '; retained in import warning: ' + r[j + 2]);
        });
        if (
          estimate !== null &&
          remaining !== null &&
          estimate - (general || 0) - (education || 0) !== remaining
        )
          warn(n, 'reported remaining differs from estimate less donations');
        const id = key([category, year, company]);
        if (donations.has(id)) throw Error('Duplicate annual donation for ' + company + ' ' + year);
        donations.set(id, {
          source_key: id,
          year_be: year,
          company_code: company,
          estimate: baht(estimate),
          general: baht(general),
          education: baht(education),
          reported_remaining: baht(remaining),
        });
        summary.rows_imported++;
        return;
      }
      const month = normalMonth(r[1]);
      if (!month) return skip(n, 'missing or invalid month');
      if (!/^\d{2}-[A-Z][a-z]{2}$/.test(clean(r[1]))) normalised('month');
      let imported = 0;
      const columns = wide ? head.flatMap((h, j) => (j >= 3 && h ? [j] : [])) : [at];
      for (const j of columns) {
        const value = satang(r[j]),
          item = wide ? head[j] : clean(r[3]),
          supplier = category === 'transport' ? clean(r[4]) : '';
        if (value === null) {
          if (clean(r[j])) warn(n, 'invalid amount in ' + head[j] + ': ' + r[j]);
          else summary.blank_amount_cells++;
          continue;
        }
        if (!item) {
          warn(n, 'missing item name');
          continue;
        }
        const id = key([category, year, month, company, item, supplier]);
        const prev = entries.get(id);
        if (prev) {
          prev.cents = sum(prev.cents, value);
          summary.merged_cells++;
        } else
          entries.set(id, {
            source_key: id,
            category_code: category,
            year_be: year,
            month,
            company_code: company,
            item,
            supplier,
            cents: value,
          });
        imported++;
      }
      if (imported) summary.rows_imported++;
      else skip(n, 'no usable amount and item');
    });
  }
  const totals = (cat, y, co, cents) => {
    const years = (report.totals[cat] ||= {}),
      companies = (years[y] ||= {}),
      prev = companies[co]?.satang || 0;
    const value = sum(prev, cents);
    companies[co] = { baht: baht(value), satang: value };
  };
  for (const r of entries.values()) totals(r.category_code, r.year_be, r.company_code, r.cents);
  for (const r of donations.values())
    totals('donations', r.year_be, r.company_code, (satang(r.general) || 0) + (satang(r.education) || 0));
  report.output = { monthly: entries.size, annual_donations: donations.size, reference: reference.length };
  return {
    report,
    entries: [...entries.values()].map(({ cents, ...r }) => ({ ...r, amount: baht(cents) })),
    donations: [...donations.values()],
    reference,
  };
}

export function makeSQL(data) {
  const out = ['begin;', 'set local standard_conforming_strings = on;'];
  for (const [table, rows, editable] of [
    ['erp_cost_entries', data.entries, true],
    ['erp_cost_donations', data.donations, true],
    ['erp_cost_donation_reference', data.reference, false],
  ]) {
    if (!rows.length) continue;
    const cols = Object.keys(rows[0]),
      mutable = cols.filter((c) => c !== 'source_key');
    for (let i = 0; i < rows.length; i += 250) {
      const batch = rows.slice(i, i + 250);
      // A manually created annual record can already own the year and company.
      // Leave it in place, including when its source_key is null.
      const annual = table === 'erp_cost_donations';
      const values = batch
        .map(
          (r) =>
            '(' +
            cols
              .map(
                (c) =>
                  quote(r[c]) +
                  (annual && c === 'year_be'
                    ? '::integer'
                    : annual && ['general', 'education', 'estimate', 'reported_remaining'].includes(c)
                      ? '::numeric'
                      : ''),
              )
              .join(',') +
            ')',
        )
        .join(',\n');
      const input = annual
        ? 'select incoming.* from (values ' +
          values +
          ') incoming(' +
          cols.join(',') +
          ') where not exists ' +
          '(select 1 from public.erp_cost_donations d where d.year_be=incoming.year_be and d.company_code=incoming.company_code ' +
          'and d.deleted_at is null and d.source_key is distinct from incoming.source_key)'
        : 'values\n' + values;
      out.push(
        'insert into public.' +
          table +
          ' as current_row (' +
          cols.join(',') +
          ') ' +
          input +
          '\non conflict (source_key) do update set ' +
          mutable.map((c) => c + '=excluded.' + c).join(',') +
          ' where ' +
          (editable ? 'not current_row.edited_in_erp and current_row.deleted_at is null and ' : '') +
          'row(' +
          mutable.map((c) => 'current_row.' + c).join(',') +
          ') is distinct from row(' +
          mutable.map((c) => 'excluded.' + c).join(',') +
          ');',
      );
    }
  }
  return out.concat('commit;', '').join('\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2),
    folder = args[0];
  if (!folder || folder.startsWith('--'))
    throw Error(
      'Usage: node tools/import-company-costs.mjs FOLDER [output.sql] [--report=path] [--expect=baseline.json] [--dry-run]',
    );
  const opts = args.slice(1);
  const unknown = opts.find((a) => a.startsWith('--') && !/^(--dry-run|--(?:expect|report)=.+)$/.test(a));
  if (unknown) throw Error('Unknown option ' + unknown);
  const outputs = opts.filter((a) => !a.startsWith('--'));
  if (outputs.length > 1) throw Error('Specify one output SQL file');
  const data = prepare(folder),
    expected = opts.find((a) => a.startsWith('--expect=')),
    reportPath = opts.find((a) => a.startsWith('--report='));
  if (expected) {
    const saved = JSON.parse(fs.readFileSync(expected.slice(9), 'utf8'));
    assert.deepEqual(data.report.totals, saved.totals);
    assert.deepEqual(data.report.output, saved.output);
  }
  const report = JSON.stringify(data.report, null, 2) + '\n';
  if (reportPath) fs.writeFileSync(reportPath.slice(9), report);
  else process.stdout.write(report);
  if (outputs[0] && !opts.includes('--dry-run')) fs.writeFileSync(outputs[0], makeSQL(data));
}
