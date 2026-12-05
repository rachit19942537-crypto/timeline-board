// Local files only. Usage: node tools/import-guarantees.mjs source.csv [out.sql] [--as-of=YYYY-MM-DD] [--limit-year=ROW:2569]
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import {
  parseCSV,
  num,
  buildModel,
  checkHeader,
  poolize,
  parseThaiDate,
  iso,
  bangkokToday,
  labels,
} from '../erp/guarantee-rules.js';

const hash = (parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const normalizedYear = (v) =>
  /^\d{2}$/.test(v) ? 2500 + Number(v) : /^2[4-9]\d{2}$/.test(v) ? Number(v) : null;
const dates = {
  start_date: 12,
  end_date: 13,
  letter_date: 16,
  contract_date: 21,
  work_start: 22,
  work_end: 23,
  receipt_date: 26,
};
export function prepare(csv, today = bangkokToday(), overrides = new Map()) {
  const rows = parseCSV(csv),
    bad = checkHeader(rows[0]);
  if (bad.length) throw Error('คอลัมน์ไม่ตรงทะเบียน: ' + bad.map((x) => x.expect).join(', '));
  const { recs } = buildModel(rows, today);
  const skipped = [],
    warnings = [],
    limits = [],
    docs = [],
    keys = new Set(),
    poolKeys = new Set();
  const company = {},
    status = {};
  const recordRows = new Set(recs.map((r) => r.row));
  function tally(o, k, r) {
    if (!Object.hasOwn(o, k))
      Object.defineProperty(o, k, {
        value: { count: 0, guaranteeSatang: 0, jobSatang: 0, missingGuarantee: 0 },
        enumerable: true,
      });
    const s = o[k];
    s.count++;
    s.guaranteeSatang += Math.round((r.amtLg || 0) * 100);
    s.jobSatang += Math.round((r.amtJob || 0) * 100);
    if (r.amtLg == null) s.missingGuarantee++;
  }
  const counts = new Map();
  for (const r of recs) {
    const key = r.co + '|' + r.lgNo;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const r of recs) {
    const cells = rows[r.row - 1],
      raw = Object.fromEntries(Object.entries(dates).map(([k, i]) => [k, cells[i]?.trim() || '']));
    // Numberless and duplicate-number letters remain separate, including genuine identical rows.
    const identity =
      r.lgNo && counts.get(r.co + '|' + r.lgNo) === 1
        ? [r.co, r.lgNo]
        : [r.co, r.lgNo, r.sheetYear, r.seq, r.type, r.bank, r.subj, r.ctNo];
    let key = 'lg:' + hash(identity);
    if (keys.has(key)) {
      let n = 2;
      while (keys.has(key + ':' + n)) n++;
      key += ':' + n;
      warnings.push({ row: r.row, reason: 'identical_source_identity' });
    }
    keys.add(key);
    docs.push({
      source_key: key,
      source_row: r.row,
      company_code: r.co,
      guarantee_type: r.type,
      bank: r.bank,
      pool_code: r.shared,
      agency_code: r.agc,
      agency_name: r.agency,
      subject: r.subj,
      guarantee_amount: r.amtLg,
      job_value: r.amtJob,
      months: r.months,
      letter_no: r.lgNo,
      bank_fee: r.fee,
      monthly_fee: r.feeMo,
      fee_two_percent: r.fee2,
      contract_no: r.ctNo,
      receipt_book: r.rBook,
      receipt_no: r.rNo,
      returned: r.st === 'done',
      sheet_year: normalizedYear(r.sheetYear),
      source_values: {
        ...raw,
        seq: r.seq,
        sheet_year: r.sheetYear,
        amounts: {
          guarantee: cells[10],
          job: cells[11],
          fee: cells[17],
          monthly: cells[18],
          two_percent: cells[19],
        },
      },
      ...Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, iso(parseThaiDate(v))])),
    });
    tally(company, r.co, r);
    tally(status, labels[r.st], r);
  }
  const limitHeaders = new Set();
  let header = 0,
    block = [];
  function finishBlock() {
    if (!header) return;
    if (overrides.get(header) === false) {
      warnings.push({ row: header, reason: 'limit_block_excluded_by_operator', rows: block.length });
      return;
    }
    const year = overrides.get(header) ?? normalizedYear(rows[header - 1][8]?.trim());
    if (!/^2[4-9]\d{2}$/.test(year)) {
      warnings.push({
        row: header,
        reason: 'limit_year_requires_confirmation',
        sourceYear: rows[header - 1][8],
        rows: block.length,
      });
      return;
    }
    const { pools, loose } = poolize(block);
    function save(p, collateral, i) {
      const identity = [year, p.bank, p.branch, p.owner, collateral, collateral ? i : ''];
      const key = 'pool:' + hash(identity);
      if (poolKeys.has(key))
        throw Error(
          'บล็อกวงเงินซ้ำปีและสาขา กรุณาตรวจปีที่แถว ' + header + ' แล้วกำหนด --limit-year=ROW:YEAR',
        );
      poolKeys.add(key);
      limits.push({
        source_key: key,
        fiscal_year: Number(year),
        bank: p.bank,
        branch: p.branch || '',
        owner_code: p.owner || '',
        collateral,
        pool_codes: [...new Set(p.codes)],
        members: p.members,
        limit_amount: p.total ?? null,
        reported_used: p.used ?? null,
        reported_left: p.left ?? null,
      });
    }
    pools.forEach((p, i) => save(p, false, i));
    loose.forEach((x, i) =>
      save(
        {
          bank: x.bank,
          branch: x.branch,
          owner: x.co,
          codes: x.code ? [x.code] : [],
          members: [x],
          total: x.total,
          used: x.used,
          left: x.left,
        },
        true,
        i,
      ),
    );
  }
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i].map((x) => x.trim()),
      n = i + 1;
    if (cells[6]?.includes('วงเงินทั้งหมด')) {
      finishBlock();
      header = n;
      limitHeaders.add(n);
      block = [];
      skipped.push({ row: n, reason: 'limit_header' });
      continue;
    }
    if (recordRows.has(n)) {
      finishBlock();
      header = 0;
      block = [];
      continue;
    }
    if (header && cells[3] && !cells[8]) {
      const total = num(cells[6]),
        used = num(cells[10]),
        left = num(cells[13]);
      const hasBalance = [total, used, left].some((value) => value != null);
      if (hasBalance)
        block.push({ branch: cells[2], co: cells[3], bank: cells[4], code: cells[5], total, used, left });
      skipped.push({ row: n, reason: hasBalance ? 'limit_detail' : 'empty_limit_detail' });
      continue;
    }
    skipped.push({ row: n, reason: cells.some(Boolean) ? 'missing_company_or_subject' : 'blank' });
  }
  finishBlock();
  for (const row of overrides.keys()) {
    if (!limitHeaders.has(row)) throw Error('แถว ' + row + ' ไม่ใช่หัวบล็อกวงเงิน กรุณาตรวจเลขแถวอีกครั้ง');
  }
  for (const group of [...Object.values(company), ...Object.values(status)]) {
    group.guaranteeBaht = group.guaranteeSatang / 100;
    group.jobBaht = group.jobSatang / 100;
  }
  return {
    docs,
    limits,
    report: {
      asOf: iso(today),
      rowsRead: rows.length - 1,
      headerRows: 1,
      rowsImported: docs.length,
      limitRows: limits.length,
      rowsSkipped: skipped.length,
      skipped,
      warnings,
      byCompany: company,
      byStatus: status,
    },
  };
}
const literal = (v) => (v == null ? 'NULL' : "'" + String(v).replaceAll("'", "''") + "'");
export function sqlFor({ docs, limits }) {
  const sql = ['begin;', 'set local standard_conforming_strings = on;'];
  function insert(table, row) {
    const fields = Object.keys(row),
      values = fields.map((k) =>
        k === 'pool_codes'
          ? 'ARRAY[' + row[k].map(literal).join(',') + ']::text[]'
          : ['source_values', 'members'].includes(k)
            ? literal(JSON.stringify(row[k])) + '::jsonb'
            : literal(row[k]),
      );
    if (table === 'erp_guarantees') {
      fields.push('company_id');
      values.push('(select id from public.erp_company where code=' + literal(row.company_code) + ')');
    }
    const changed = fields.filter((f) => f !== 'source_key');
    sql.push(
      'insert into public.' +
        table +
        ' as old (' +
        fields.join(',') +
        ') values (' +
        values.join(',') +
        ') on conflict (source_key) do update set ' +
        changed.map((f) => f + '=excluded.' + f).join(',') +
        ' where not old.edited_in_erp and old.deleted_at is null and row(' +
        changed.map((f) => 'old.' + f).join(',') +
        ') is distinct from row(' +
        changed.map((f) => 'excluded.' + f).join(',') +
        ');',
    );
  }
  docs.forEach((r) => insert('erp_guarantees', r));
  limits.forEach((r) => insert('erp_guarantee_limits', r));
  return sql.concat('commit;', '').join('\n');
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input, ...args] = process.argv.slice(2);
  if (!input) throw Error('Usage: source.csv [out.sql] [--as-of=YYYY-MM-DD] [--limit-year=ROW:YEAR]');
  const overrides = new Map();
  let out,
    expected = null,
    today = bangkokToday();
  for (const a of args) {
    if (a.startsWith('--as-of=')) {
      today = parseThaiDate(a.slice(8));
      if (!today) throw Error('invalid date');
    } else if (/^--expect-count=\d+$/.test(a)) expected = Number(a.split('=')[1]);
    else if (/^--skip-limit-block=\d+$/.test(a)) overrides.set(Number(a.split('=')[1]), false);
    else if (/^--limit-year=\d+:2[4-9]\d{2}$/.test(a)) {
      const [row, year] = a.slice(13).split(':').map(Number);
      overrides.set(row, year);
    } else if (a.startsWith('--') || out) throw Error('unknown argument');
    else out = a;
  }
  const prepared = prepare(fs.readFileSync(input, 'utf8'), today, overrides);
  if (expected != null && prepared.docs.length !== expected)
    throw Error('จำนวนหนังสือไม่ตรงกับที่ยืนยัน: ' + prepared.docs.length + ' / ' + expected);
  if (out && prepared.report.warnings.some((w) => w.reason === 'limit_year_requires_confirmation'))
    throw Error(
      'ยืนยันปีวงเงินก่อนออก SQL: ' +
        prepared.report.warnings
          .filter((w) => w.reason === 'limit_year_requires_confirmation')
          .map((w) => 'แถว ' + w.row + ' (' + w.sourceYear + ')')
          .join(', ') +
        ' ใช้ --limit-year=ROW:YEAR หรือ --skip-limit-block=ROW',
    );
  if (out) {
    if (resolve(input) === resolve(out)) throw Error('input and output are the same file');
    fs.writeFileSync(out, sqlFor(prepared), { flag: 'wx' });
  }
  console.log(JSON.stringify(prepared.report, null, 2));
}
