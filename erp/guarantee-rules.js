// Shared definitions from the owner’s LG dashboard. Calendar dates are civil dates.
function parseCSV(text) {
  const rows = [];
  let row = [],
    f = '',
    q = false;
  text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += c;
    } else {
      if (c === '"') q = true;
      else if (c === ',') {
        row.push(f);
        f = '';
      } else if (c === '\n') {
        row.push(f);
        rows.push(row);
        row = [];
        f = '';
      } else if (c !== '\r') f += c;
    }
  }
  if (f !== '' || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows;
}

/* ---------- numbers & dates ---------- */
function num(s) {
  if (s == null) return null;
  const t = String(s).replace(/[,\s฿]/g, '');
  if (!t || t === '-' || t === '–') return null;
  const v = parseFloat(t);
  return Number.isFinite(v) ? v : null;
}
const MON_FULL = {
  มกราคม: 1,
  กุมภาพันธ์: 2,
  มีนาคม: 3,
  เมษายน: 4,
  พฤษภาคม: 5,
  มิถุนายน: 6,
  กรกฎาคม: 7,
  สิงหาคม: 8,
  กันยายน: 9,
  ตุลาคม: 10,
  พฤศจิกายน: 11,
  ธันวาคม: 12,
};
const MON = { มค: 1, กพ: 2, มีค: 3, เมย: 4, เมษ: 4, พค: 5, มิย: 6, กค: 7, สค: 8, กย: 9, ตค: 10, พย: 11, ธค: 12 };
const MONTH_TH = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];
function parseThaiDate(s) {
  if (s == null) return null;
  s = String(s).trim();
  if (!s || s === '-' || s === '–') return null;
  /* วันที่ต้องมีจริง — 31 เม.ย. / 29 ก.พ. 68 ต้องไม่ถูกปัดไปวันถัดไปเงียบ ๆ */
  const mk = (y, mo, d) => {
    if (y > 2400) y -= 543;
    const dt = new Date(y, mo - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? dt : null;
  };
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/); /* 2025-11-02 (ISO) */
  if (m) return mk(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2}|\d{4})$/); /* 02/11/2564 · 2/11/64 */
  if (m) {
    let y = +m[3];
    if (m[3].length === 2) y += 2500;
    return mk(y, +m[2], +m[1]);
  }
  m = s.match(/^(\d{1,2})\s*([^\d\s][^\d]*?)\s*(\d{2,4})$/); /* 10 ก.พ. 64 · 30เมษ69 · 15 พฤศจิกายน 2568 */
  if (!m) return null;
  const day = +m[1],
    key = m[2].replace(/[.\s]/g, '');
  let y = +m[3],
    mo = MON[key] || MON_FULL[key];
  if (!mo) {
    for (const k in MON) {
      if (key.indexOf(k.slice(0, 2)) === 0) {
        mo = MON[k];
        break;
      }
    }
  }
  if (!mo) {
    for (const k in MON_FULL) {
      if (key.indexOf(k.slice(0, 4)) === 0) {
        mo = MON_FULL[k];
        break;
      }
    }
  }
  if (!mo) return null;
  if (y < 100) y += 2500;
  return mk(y, mo, day);
}
const DAY = 864e5;
/* ปีงบประมาณไทย: 1 ต.ค. ของปีก่อน ถึง 30 ก.ย. — คืนค่าเป็นเลข 2 หลัก เช่น '68' */
function fiscalYear(d) {
  const be = d.getFullYear() + 543;
  return String(d.getMonth() >= 9 ? be + 1 : be).slice(-2);
}
const fmtDate = (d) =>
  d ? `${d.getDate()} ${MONTH_TH[d.getMonth()]} ${String(d.getFullYear() + 543).slice(-2)}` : '—';
const fmtM = (v) =>
  v == null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtC = (v) => (v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 0 }));
/* ---------- model ---------- */
const C = {
  no: 0,
  year: 1,
  type: 2,
  co: 3,
  bank: 4,
  shared: 5,
  agc: 6,
  agency: 7,
  subj: 8,
  amtLg: 10,
  amtJob: 11,
  dStart: 12,
  dEnd: 13,
  months: 14,
  lgNo: 15,
  lgDate: 16,
  fee: 17,
  feeMo: 18,
  fee2: 19,
  ctNo: 20,
  ctDate: 21,
  wStart: 22,
  wEnd: 23,
  rBook: 24,
  rNo: 25,
  rDate: 26,
};

function buildModel(rows, today) {
  const T = today ? new Date(today) : new Date();
  T.setHours(0, 0, 0, 0);
  const g = (r, i) => (r && r[i] != null ? String(r[i]).trim() : '');
  const recs = [],
    limits = Object.create(null);
  let curYear = null;

  rows.slice(1).forEach((r, idx) => {
    // block header of the credit-limit summary
    if (g(r, 6).indexOf('วงเงินทั้งหมด') >= 0) {
      curYear = g(r, 8) || null;
      if (curYear && !limits[curYear]) limits[curYear] = [];
      return;
    }
    // credit-limit rows: company present, subject empty
    if (curYear && g(r, 3) && !g(r, 8)) {
      const total = num(g(r, 6)),
        used = num(g(r, 10)),
        left = num(g(r, 13));
      if (total != null || used != null || left != null)
        limits[curYear].push({ branch: g(r, 2), co: g(r, 3), bank: g(r, 4), code: g(r, 5), total, used, left });
      return;
    }
    // LG record: needs company + subject
    if (!g(r, C.co) || !g(r, C.subj)) return;
    curYear = null;
    const subj = g(r, C.subj);
    const dEnd = parseThaiDate(g(r, C.dEnd)),
      dStart = parseThaiDate(g(r, C.dStart));
    const returned = /คืน\S*แล้ว/.test(subj);
    const { days, st } = classify(dStart, dEnd, returned, T);
    /* ปีงบของงาน = ปีงบประมาณไทย (1 ต.ค. – 30 ก.ย.) ของ "วันที่เริ่มค้ำ"
       ถ้าไม่มีวันเริ่ม จึงค่อยใช้คอลัมน์ "ปี" ที่กรอกไว้ในชีต */
    const sheetYear = g(r, C.year) || 'ไม่ระบุ';
    const fyYear = dStart ? fiscalYear(dStart) : null;
    recs.push({
      row: idx + 2,
      seq: g(r, C.no),
      year: fyYear || sheetYear,
      sheetYear,
      yearFromStart: !!fyYear,
      type: g(r, C.type) || '—',
      co: g(r, C.co),
      bank: g(r, C.bank) || '—',
      shared: g(r, C.shared),
      agc: g(r, C.agc),
      agency: g(r, C.agency),
      agLabel: (g(r, C.agc) || g(r, C.agency) || '—').split('/')[0].trim(),
      subj,
      amtLg: num(g(r, C.amtLg)),
      amtJob: num(g(r, C.amtJob)),
      dStart,
      dEnd,
      dStartRaw: g(r, C.dStart),
      dEndRaw: g(r, C.dEnd),
      months: g(r, C.months),
      lgNo: g(r, C.lgNo),
      lgDate: g(r, C.lgDate),
      fee: num(g(r, C.fee)),
      feeMo: num(g(r, C.feeMo)),
      fee2: num(g(r, C.fee2)),
      ctNo: g(r, C.ctNo),
      ctDate: g(r, C.ctDate),
      wStart: g(r, C.wStart),
      wEnd: g(r, C.wEnd),
      rBook: g(r, C.rBook),
      rNo: g(r, C.rNo),
      rDate: g(r, C.rDate),
      st,
      days,
    });
  });
  return { recs, limits, asOf: T };
}

/* group the credit-limit rows of one year into bank pools.
   A row carrying a total starts a pool (the bank credit line); rows after it
   without a total are the other companies drawing on the same pool.
   The sheet books คงเหลือ only on the pool row, so pool usage = total - left. */
function poolize(list) {
  const pools = [],
    loose = [];
  let cur = null;
  const isCash = (b) => /เช็ค|เงินสด|เงินโอน/.test(b || '');
  (list || []).forEach((x) => {
    if (isCash(x.bank)) {
      // cheque / cash is collateral, not a credit line
      cur = null;
      if ((x.used || 0) > 0) loose.push(x);
      return;
    }
    if (x.total != null && x.total > 0) {
      const left = x.left != null ? x.left : Math.max(0, x.total - (x.used || 0));
      cur = {
        branch: x.branch,
        bank: x.bank,
        owner: x.co,
        total: x.total,
        left,
        used: Math.max(0, x.total - left),
        codes: x.code ? [x.code] : [],
        members: [{ co: x.co, used: x.used || 0, code: x.code }],
      };
      pools.push(cur);
    } else if (cur && x.bank === cur.bank) {
      cur.members.push({ co: x.co, used: x.used || 0, code: x.code });
      if (x.code) cur.codes.push(x.code);
    } else {
      cur = null;
      if ((x.used || 0) > 0 || (x.left || 0) > 0) loose.push(x);
    }
  });
  return { pools, loose };
}

const EXPECT = {
  1: 'ปี',
  2: 'Title',
  3: 'บริษัท',
  4: 'ธนาคาร',
  8: 'เรื่อง',
  10: 'จำนวนเงินค้ำ',
  11: 'จำนวนเงินงาน',
  12: 'วันที่เริ่มค้ำ',
  13: 'วันที่สิ้นสุดค้ำ',
  17: 'ค่าธรรมเนียมจากธนาคาร',
  20: 'สัญญาเลขที่',
};
function checkHeader(head) {
  const bad = [];
  for (const i in EXPECT) {
    const got = String((head && head[i]) || '').replace(/\s/g, '');
    if (got.indexOf(EXPECT[i].replace(/\s/g, '')) < 0)
      bad.push({ col: +i, expect: EXPECT[i], got: (head && head[i]) || '' });
  }
  return bad;
}

const isActive = (r) => r.st === 'ok' || r.st === 'warn';

/* how long has each overdue guarantee been sitting past its end date */
function agingBuckets(recs) {
  const B = [
    { label: '1–30 วัน', lo: 0, hi: 30 },
    { label: '31–90 วัน', lo: 31, hi: 90 },
    { label: '91–180 วัน', lo: 91, hi: 180 },
    { label: '181–365 วัน', lo: 181, hi: 365 },
    { label: '365+ วัน', lo: 366, hi: 1e9 },
  ];
  const over = recs.filter((r) => (r.st === 'late' || r.st === 'old') && r.days != null);
  return B.map((b) => {
    const rs = over.filter((r) => {
      const d = -r.days;
      return d >= b.lo && d <= b.hi;
    });
    return { label: b.label, recs: rs, n: rs.length, amt: rs.reduce((s, r) => s + (r.amtLg || 0), 0) };
  });
}

/* month-by-month: how much guarantee value falls due (i.e. credit comes back) */
function releaseSchedule(recs, months, today) {
  const T = today ? new Date(today) : new Date();
  T.setHours(0, 0, 0, 0);
  const d0 = new Date(T.getFullYear(), T.getMonth(), 1);
  const out = [];
  for (let i = 0; i < months; i++) {
    const d = new Date(d0.getFullYear(), d0.getMonth() + i, 1);
    out.push({
      d,
      label: MONTH_TH[d.getMonth()] + ' ' + String(d.getFullYear() + 543).slice(-2),
      n: 0,
      amt: 0,
      recs: [],
    });
  }
  recs
    .filter((r) => isActive(r) && r.dEnd)
    .forEach((r) => {
      const k = out.findIndex(
        (m) => m.d.getFullYear() === r.dEnd.getFullYear() && m.d.getMonth() === r.dEnd.getMonth(),
      );
      if (k >= 0) {
        out[k].n++;
        out[k].amt += r.amtLg || 0;
        out[k].recs.push(r);
      }
    });
  let run = 0;
  out.forEach((m) => {
    run += m.amt;
    m.cum = run;
  });
  return out;
}

/* group + total, tail folded into "อื่น ๆ" so the palette never cycles */
function groupBy(recs, key, limit) {
  const m = Object.create(null);
  recs.forEach((r) => {
    const k = (typeof key === 'function' ? key(r) : r[key]) || '—';
    m[k] = m[k] || { key: k, n: 0, amt: 0, job: 0, fee: 0, recs: [] };
    m[k].n++;
    m[k].amt += r.amtLg || 0;
    m[k].job += r.amtJob || 0;
    m[k].fee += r.feeMo || 0;
    m[k].recs.push(r);
  });
  let arr = Object.values(m).sort((a, b) => b.amt - a.amt || b.n - a.n);
  if (limit && arr.length > limit) {
    const tail = arr.slice(limit);
    const rest = { key: 'อื่น ๆ (' + tail.length + ')', n: 0, amt: 0, job: 0, fee: 0, recs: [] };
    tail.forEach((t) => {
      rest.n += t.n;
      rest.amt += t.amt;
      rest.job += t.job;
      rest.fee += t.fee;
      rest.recs = rest.recs.concat(t.recs);
    });
    arr = arr.slice(0, limit);
    if (rest.n) arr.push(rest);
  }
  const total = arr.reduce((s, x) => s + x.amt, 0);
  let run = 0;
  arr.forEach((x) => {
    run += x.amt;
    x.share = total ? x.amt / total : 0;
    x.cumShare = total ? run / total : 0;
  });
  return arr;
}

/* guarantee value as a % of contract value — 5% is the norm; flag the rest */
function ratioStats(recs) {
  const rs = recs
    .filter((r) => r.amtLg > 0 && r.amtJob > 0)
    .map((r) => ({ rec: r, pct: (r.amtLg / r.amtJob) * 100 }));
  const sorted = rs.map((x) => x.pct).sort((a, b) => a - b);
  const median = sorted.length
    ? sorted.length % 2
      ? sorted[(sorted.length - 1) / 2]
      : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
    : null;
  const bins = [
    { label: 'ต่ำกว่า 4%', lo: -1e9, hi: 4 },
    { label: '4–4.9%', lo: 4, hi: 4.999 },
    { label: '5% (มาตรฐาน)', lo: 4.999, hi: 5.001 },
    { label: '5.1–10%', lo: 5.001, hi: 10 },
    { label: 'เกิน 10%', lo: 10, hi: 1e9 },
  ].map((b) => {
    const g = rs.filter((x) => x.pct > b.lo && x.pct <= b.hi);
    return { label: b.label, n: g.length, recs: g.map((x) => x.rec) };
  });
  const odd = rs
    .filter((x) => x.pct < 4.5 || x.pct > 5.5)
    .sort((a, b) => Math.abs(b.pct - 5) - Math.abs(a.pct - 5));
  return { list: rs, median, bins, odd, counted: rs.length, uncounted: recs.length - rs.length };
}

function poolRecords(recs, pool, year) {
  const codes = (pool && pool.codes) || [];
  if (!codes.length) return [];
  /* credit-limit blocks label the year "2570"; the LG rows label it "70" */
  const yr = year == null ? null : String(year).replace(/^\d{2}(\d{2})$/, '$1');
  return recs
    .filter((r) => codes.indexOf(r.shared) >= 0 && (!yr || r.sheetYear === yr))
    .sort((a, b) => (b.amtLg || 0) - (a.amtLg || 0));
}

/* จุดที่ควรแก้ในทะเบียน — แยกเฉพาะกรณีที่ "ผิดปกติจริง" ไม่ใช่กรณีที่ยังไม่ถึงเวลากรอก */
function dataIssues(recs) {
  const out = [];
  const add = (key, label, hint, rs) => {
    if (rs.length) out.push({ key, label, hint, recs: rs, n: rs.length });
  };
  const issued = recs.filter((r) => r.st !== 'pend'); /* ออกหนังสือแล้ว จึงควรมีข้อมูลครบ */

  add(
    'noamt',
    'ยังมีผลแต่ไม่ได้กรอกจำนวนเงินค้ำ',
    'ทำให้ยอดรวมและวงเงินที่ผูกอยู่ต่ำกว่าความจริง',
    recs.filter((r) => (r.st === 'ok' || r.st === 'warn') && !r.amtLg),
  );
  add(
    'old',
    'หมดอายุเกิน 1 ปีแต่ยังไม่ปิดในทะเบียน',
    'ถ้าคืนหนังสือแล้วให้บันทึกวันที่คืนหนังสือ จะได้ไม่ค้างในระบบ',
    recs.filter((r) => r.st === 'old'),
  );
  add(
    'baddate',
    'วันที่อ่านไม่ออกหรือไม่มีจริง',
    'เช่น 31 เม.ย. / 29 ก.พ. ปีที่ไม่ใช่อธิกสุรทิน / รูปแบบที่ระบบไม่รู้จัก — แก้ในทะเบียนให้เป็นรูปแบบ “10 ก.พ. 68”',
    recs.filter(
      (r) => (r.dStartRaw && r.dStartRaw !== '-' && !r.dStart) || (r.dEndRaw && r.dEndRaw !== '-' && !r.dEnd),
    ),
  );
  add(
    'noend',
    'มีวันเริ่มค้ำ แต่ไม่มีวันสิ้นสุด',
    'ระบบคำนวณสถานะและวันครบกำหนดให้ไม่ได้',
    recs.filter((r) => r.st === 'na' && !(r.dEndRaw && r.dEndRaw !== '-')),
  );
  add(
    'noctno',
    'ประเภท “สัญญา” แต่ไม่มีเลขสัญญา',
    'อ้างอิงกลับไปที่สัญญาไม่ได้',
    issued.filter((r) => /สัญญา/.test(r.type) && !r.ctNo),
  );
  add(
    'nolgno',
    'ออกหนังสือค้ำแล้วแต่ไม่มีเลขหนังสือ',
    'ตามเรื่องกับธนาคารยาก',
    issued.filter((r) => !r.lgNo),
  );
  add(
    'noagency',
    'ไม่ได้ระบุหน่วยงาน',
    'จัดกลุ่มและหาความกระจุกตัวไม่ได้',
    recs.filter((r) => !r.agc && !r.agency),
  );

  /* เลขหนังสือค้ำซ้ำ */
  const byLg = Object.create(null);
  recs.filter((r) => r.lgNo).forEach((r) => (byLg[r.lgNo] = byLg[r.lgNo] || []).push(r));
  const dupLg = [].concat(...Object.values(byLg).filter((v) => v.length > 1));
  add('duplg', 'เลขหนังสือค้ำซ้ำกัน', 'อาจบันทึกซ้ำ หรือใช้เลขผิดฉบับ', dupLg);

  /* แถวที่ซ้ำกันทุกช่องสำคัญ */
  const seen = Object.create(null),
    dupRow = [];
  recs.forEach((r) => {
    const k = [r.co, r.bank, r.type, r.subj, r.amtLg, r.dStartRaw, r.dEndRaw].join('|');
    if (seen[k]) {
      if (dupRow.indexOf(seen[k]) < 0) dupRow.push(seen[k]);
      dupRow.push(r);
    } else seen[k] = r;
  });
  add('duprow', 'แถวที่เหมือนกันทุกช่อง', 'อาจกรอกซ้ำ — หรือเป็นคนละงานที่บังเอิญเหมือนกัน ควรตรวจ', dupRow);

  /* คอลัมน์ "จำนวน(เดือน)" ไม่ตรงกับช่วงวันเริ่ม–สิ้นสุดค้ำ (คลาดเกิน 1 เดือน) */
  const monthsOf = (r) =>
    (r.dEnd.getFullYear() - r.dStart.getFullYear()) * 12 +
    (r.dEnd.getMonth() - r.dStart.getMonth()) +
    (r.dEnd.getDate() >= r.dStart.getDate() - 3 ? 0 : -1);
  add(
    'months',
    'จำนวนเดือนไม่ตรงกับช่วงวันที่ค้ำ',
    'คอลัมน์ “จำนวน(เดือน)” กับวันเริ่ม–สิ้นสุดค้ำขัดกัน — วันที่ใดวันหนึ่งหรือจำนวนเดือนน่าจะกรอกผิด',
    recs.filter(
      (r) =>
        r.dStart &&
        r.dEnd &&
        r.months &&
        !isNaN(parseFloat(r.months)) &&
        Math.abs(monthsOf(r) - parseFloat(r.months)) > 1,
    ),
  );
  /* วันสิ้นสุดค้ำมาก่อนวันเริ่ม */
  add(
    'order',
    'วันสิ้นสุดค้ำมาก่อนวันเริ่มค้ำ',
    'วันที่กรอกสลับกันหรือปีผิด',
    recs.filter((r) => r.dStart && r.dEnd && r.dEnd < r.dStart),
  );

  /* อัตราหลักประกันผิดจาก 5% */
  add(
    'ratio',
    'อัตราหลักประกันไม่เท่ากับ 5%',
    'ตรวจว่ากรอกตัวเลขถูกหรือมีเงื่อนไขพิเศษ',
    recs.filter((r) => r.amtLg && r.amtJob && Math.abs((r.amtLg / r.amtJob) * 100 - 5) > 0.01),
  );

  return out;
}

const LG_RATE = 0.05,
  FEE_RATE = 0.02;
function feeOf(r) {
  if (r.feeMo) return { v: r.feeMo, est: false, src: 'sheet', lg: r.amtLg };
  if (r.amtLg) return { v: (r.amtLg * FEE_RATE) / 12, est: true, src: 'lg', lg: r.amtLg };
  if (r.amtJob)
    return { v: (r.amtJob * LG_RATE * FEE_RATE) / 12, est: true, src: 'job', lg: r.amtJob * LG_RATE };
  return null;
}
/* คำอธิบายเป็นตัวเลขจริงของรายการนั้น (ใช้ใน tooltip และลิ้นชักรายละเอียด) */

export function classify(start, end, returned, today) {
  const days = end ? Math.round((end - today) / DAY) : null;
  const st = returned
    ? 'done'
    : days == null
      ? start
        ? 'na'
        : 'pend'
      : days < -365
        ? 'old'
        : days < 0
          ? 'late'
          : days <= 90
            ? 'warn'
            : 'ok';
  return { days, st };
}
export function bangkokToday() {
  return parseThaiDate(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
  );
}
export const labels = {
  ok: 'ปกติ',
  warn: 'ใกล้ครบ ≤90 วัน',
  late: 'เลยกำหนด',
  old: 'หมดอายุเกิน 1 ปี',
  done: 'คืนแล้ว',
  na: 'ไม่ระบุวันสิ้นสุด',
  pend: 'ยังไม่ออกหนังสือ',
};
export const isBid = (r) => /ยื่นซอง/.test(r.type);
export const iso = (d) =>
  d
    ? [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(
        '-',
      )
    : null;
export const amount = (rows) => rows.reduce((s, r) => s + Math.round((r.amtLg || 0) * 100), 0) / 100;
export function fromDB(db, today = bangkokToday()) {
  const dStart = parseThaiDate(db.start_date),
    dEnd = parseThaiDate(db.end_date),
    raw = db.source_values || {};
  return {
    id: db.id,
    row: db.id,
    db,
    year: String(db.fiscal_year || 'ไม่ระบุ').replace(/^25(\d\d)$/, '$1'),
    sheetYear: String(db.sheet_year || '').slice(-2),
    type: db.guarantee_type || '—',
    co: db.company_code,
    bank: db.bank || '—',
    shared: db.pool_code || '',
    agc: db.agency_code || '',
    agency: db.agency_name || '',
    agLabel: (db.agency_code || db.agency_name || '—').split('/')[0].trim(),
    subj: db.subject,
    amtLg: db.guarantee_amount,
    amtJob: db.job_value,
    feeMo: db.monthly_fee,
    fee: db.bank_fee,
    fee2: db.fee_two_percent,
    months: db.months || '',
    lgNo: db.letter_no || '',
    ctNo: db.contract_no || '',
    dStart,
    dEnd,
    dStartRaw: db.start_date || (!parseThaiDate(raw.start_date) && raw.start_date) || '',
    dEndRaw: db.end_date || (!parseThaiDate(raw.end_date) && raw.end_date) || '',
    ...classify(dStart, dEnd, db.returned, today),
  };
}
export {
  parseCSV,
  num,
  parseThaiDate,
  fiscalYear,
  fmtDate,
  fmtM,
  buildModel,
  poolize,
  checkHeader,
  isActive,
  agingBuckets,
  releaseSchedule,
  groupBy,
  ratioStats,
  dataIssues,
  poolRecords,
  feeOf,
};

export function poolRows(limits, year) {
  return limits
    .filter((x) => !x.collateral && String(x.fiscal_year) === String(year))
    .map((x) => {
      const total = x.limit_amount ?? 0,
        left = x.reported_left ?? Math.max(0, total - (x.reported_used ?? 0));
      return {
        id: x.id,
        branch: x.branch,
        bank: x.bank,
        owner: x.owner_code,
        total,
        left,
        used: Math.max(0, total - left),
        codes: x.pool_codes || [],
        members: x.members || [],
      };
    });
}
export const formatMoney = (n) => fmtM(n) + ' บาท';
export function brief(base, pools, LY, today = bangkokToday()) {
  const act = base.filter(isActive);
  const tot = pools.reduce((s, p) => s + p.total, 0),
    left = pools.reduce((s, p) => s + p.left, 0),
    used = tot - left;
  const exposure = act.reduce((s, r) => s + (r.amtLg || 0), 0);
  const late = base.filter((r) => r.st === 'late' && !isBid(r)),
    old = base.filter((r) => r.st === 'old');
  const stuck = late.concat(old),
    stuckAmt = stuck.reduce((s, r) => s + (r.amtLg || 0), 0);
  const soon90 = base.filter((r) => r.st === 'warn'),
    soon90Amt = soon90.reduce((s, r) => s + (r.amtLg || 0), 0);
  const pend = base.filter((r) => r.st === 'pend'),
    need = pend.reduce((s, r) => s + (r.amtLg || 0), 0);
  const sched = releaseSchedule(base, 6, today),
    rel3 = sched.slice(0, 3).reduce((s, m) => s + m.amt, 0),
    rel6 = sched.reduce((s, m) => s + m.amt, 0);
  const byAg = groupBy(act, 'agLabel', 99),
    byBank = groupBy(act, 'bank', 99);
  const feeMo = act.reduce((s, r) => s + (r.feeMo || 0), 0),
    feeStuck = stuck.reduce((s, r) => s + (r.feeMo || 0), 0);
  const noAmt = act.filter((r) => !r.amtLg).length,
    issues = dataIssues(base).reduce((s, i) => s + (i.recs ? i.recs.length : 0), 0);
  const fyNow = fiscalYear(today),
    fyPrev = String(+fyNow - 1).slice(-2);
  const sumY = (y) => base.filter((r) => r.year === y).reduce((s, r) => s + (r.amtLg || 0), 0);
  const yNow = sumY(fyNow),
    yPrev = sumY(fyPrev);
  /* วงเงินรายก้อน: งานรอออกหนังสือที่จะไปใช้ก้อนนั้น (จับคู่ด้วยรหัส "ใช้ร่วม") */
  const poolInfo = pools.map((p) => {
    const pn = pend.filter((r) => p.codes.indexOf(r.shared) >= 0),
      pneed = pn.reduce((s, r) => s + (r.amtLg || 0), 0);
    const back = stuck.filter((r) => p.codes.indexOf(r.shared) >= 0).reduce((s, r) => s + (r.amtLg || 0), 0);
    return {
      p,
      name: p.bank + (p.branch ? ' ' + p.branch : ''),
      pct: p.total ? p.used / p.total : 0,
      pneed,
      pn: pn.length,
      after: p.left - pneed,
      back,
    };
  });
  const unmatched = pend.filter((r) => !pools.some((p) => p.codes.includes(r.shared)));
  const tight = poolInfo.filter((x) => x.pct >= 0.75).sort((a, b) => b.pct - a.pct);
  const short = poolInfo.filter((x) => x.after < 0).sort((a, b) => a.after - b.after);
  const roomy = poolInfo.filter((x) => x.after > 0).sort((a, b) => b.after - a.after);
  const pc = (v) => Math.round(v * 100) + '%';

  /* ---- 1. สรุปสถานการณ์ ---- */
  const facts = [
    `ภาระค้ำที่ยังผูกอยู่ ${formatMoney(exposure)} (${act.length} ฉบับ) จากงานมูลค่า ${formatMoney(act.reduce((s, r) => s + (r.amtJob || 0), 0))}`,
    pools.length
      ? `วงเงินธนาคารปีงบ ${String(LY)} รวม ${formatMoney(tot)} ใช้ไป ${formatMoney(used)} (${tot ? pc(used / tot) : '0%'}) เหลือ ${formatMoney(left)}`
      : 'ยังไม่ได้บันทึกวงเงินธนาคารของปีนี้',
    `รอออกหนังสือค้ำ ${pend.length} ฉบับ ต้องใช้วงเงินอีก ${formatMoney(need)}`,
    `ครบกำหนดใน 90 วัน ${soon90.length} ฉบับ (${formatMoney(soon90Amt)}) · จะได้วงเงินคืนใน 3 เดือน ${formatMoney(rel3)} / 6 เดือน ${formatMoney(rel6)}`,
    stuck.length
      ? `เลยกำหนดแต่ยังไม่ได้เรียกคืน ${stuck.length} ฉบับ กินวงเงินอยู่ ${formatMoney(stuckAmt)}`
      : 'ไม่มีหนังสือค้ำที่เลยกำหนดค้างเรียกคืน',
    `ค่าธรรมเนียมค้ำที่จ่ายอยู่ ${fmtM(feeMo)} บาท/เดือน (ปีละราว ${formatMoney(feeMo * 12)})`,
  ];

  /* ---- 2. วิเคราะห์ ---- */
  const ana = [];
  if (pools.length) {
    const h = tot ? left / tot : 0;
    ana.push({
      lvl: h < 0.15 ? 'crit' : h < 0.3 ? 'warn' : 'good',
      text:
        h < 0.15
          ? `วงเงินตึงมาก เหลือเพียง ${pc(h)} — รับงานใหม่ที่ต้องวางหลักประกันแทบไม่ได้`
          : h < 0.3
            ? `วงเงินเริ่มตึง เหลือ ${pc(h)} — ต้องบริหารการเรียกคืนให้ทันงานใหม่`
            : `วงเงินยังผ่อนคลาย เหลือ ${pc(h)} ของวงเงินทั้งหมด`,
    });
    if (tight.length)
      ana.push({
        lvl: 'warn',
        text: `ก้อนที่ตึง (ใช้ ≥75%): ${tight.map((x) => `${String(x.name)} ${pc(x.pct)}`).join(' · ')}`,
      });
    if (short.length)
      ana.push({
        lvl: 'crit',
        text: `ถ้าออกหนังสือให้งานที่รออยู่ครบ ก้อน ${short.map((x) => `${String(x.name)} จะขาด ${formatMoney(-x.after)}`).join(' · ')}`,
      });
    else if (need > 0 && !unmatched.length)
      ana.push({
        lvl: 'good',
        text: `งานที่รออยู่ทั้งหมดใช้วงเงินได้โดยไม่มีก้อนไหนขาด — ออกหนังสือครบแล้วยังเหลือ ${formatMoney(left - need)}`,
      });
  }
  if (byAg.length) {
    const a = byAg[0];
    ana.push({
      lvl: a.share > 0.5 ? 'warn' : 'info',
      text: `ภาระค้ำกระจุกที่ ${String(a.key)} ${pc(a.share)} (${a.n} ฉบับ)${byAg[1] ? ` รองลงมา ${String(byAg[1].key)} ${pc(byAg[1].share)}` : ''}${a.share > 0.5 ? ' — ถ้าหน่วยงานนี้เลื่อนตรวจรับ วงเงินจะค้างเป็นก้อนใหญ่' : ''}`,
    });
  }
  if (byBank.length) {
    const b = byBank[0];
    ana.push({
      lvl: b.share > 0.6 ? 'warn' : 'info',
      text: `พึ่งพา ${String(b.key)} ${pc(b.share)} ของภาระค้ำทั้งหมด${b.share > 0.6 ? ' — เสี่ยงถ้าธนาคารเดียวปรับเงื่อนไข' : ''}`,
    });
  }
  if (yPrev || yNow)
    ana.push({
      lvl: 'info',
      text: `หนังสือค้ำที่ออกปีงบ ${fyNow} ${formatMoney(yNow)} เทียบปีงบ ${fyPrev} ${formatMoney(yPrev)} (${yPrev ? (yNow >= yPrev ? '+' : '') + Math.round(((yNow - yPrev) / yPrev) * 100) + '%' : 'ไม่มีฐานเทียบ'})`,
    });
  if (stuck.length)
    ana.push({
      lvl: 'crit',
      text: `วงเงินที่ค้างเพราะยังไม่เรียกคืน ${formatMoney(stuckAmt)} = ${tot ? pc(stuckAmt / tot) : '—'} ของวงเงินทั้งหมด${feeStuck ? ` และยังเสียค่าธรรมเนียมเปล่า ${fmtM(feeStuck)} บาท/เดือน` : ''}`,
    });
  if (noAmt || issues)
    ana.push({
      lvl: 'warn',
      text: `คุณภาพข้อมูล: ${noAmt ? `${noAmt} ฉบับที่ยังมีผลไม่มีจำนวนเงินค้ำ` : ''}${noAmt && issues ? ' · ' : ''}${issues ? `พบจุดต้องแก้ในทะเบียน ${issues} รายการ` : ''} — ตัวเลขข้างต้นจึงอาจต่ำกว่าจริง`,
    });

  /* ---- 3. แนะนำการตัดสินใจ (เรียงตามความเร่งด่วน) ---- */
  const rec = [];
  if (stuck.length)
    rec.push({
      rows: stuck,
      lvl: 'crit',
      go: 'due',
      text: `เรียกคืนหนังสือค้ำที่เลยกำหนด ${stuck.length} ฉบับ จะปลดวงเงินกลับมา ${formatMoney(stuckAmt)}${
        poolInfo.filter((x) => x.back > 0).length
          ? ' (กลับเข้าก้อน ' +
            poolInfo
              .filter((x) => x.back > 0)
              .sort((a, b) => b.back - a.back)
              .slice(0, 3)
              .map((x) => `${String(x.name)} ${formatMoney(x.back)}`)
              .join(', ') +
            ')'
          : ''
      }${feeStuck ? ` และหยุดจ่ายค่าธรรมเนียม ${fmtM(feeStuck)} บาท/เดือน` : ''}`,
    });
  short.forEach((x) =>
    rec.push({
      rows: pend.filter((r) => x.p.codes.includes(r.shared)),
      lvl: 'crit',
      go: 'lim',
      text: `ก้อน ${String(x.name)} จะไม่พอ สำหรับงานที่รอ ${x.pn} ฉบับ (ขาด ${formatMoney(-x.after)}) — ${roomy.length ? `ย้ายงานใหม่ไปใช้ ${String(roomy[0].name)} ที่จะยังเหลือ ${formatMoney(roomy[0].after)}` : 'ต้องขอเพิ่มวงเงินหรือรอเรียกคืนของเก่า'}`,
    }),
  );
  if (tight.length && roomy.length && !short.length)
    rec.push({
      rows: poolRecords(base, tight[0].p, LY),
      lvl: 'warn',
      go: 'lim',
      text: `งานใหม่ให้ใช้ ${String(roomy[0].name)} (เหลือมากสุด ${formatMoney(roomy[0].p.left)}) แทน ${String(tight[0].name)} ที่ใช้ไปแล้ว ${pc(tight[0].pct)}`,
    });
  if (soon90.length)
    rec.push({
      rows: soon90,
      lvl: 'info',
      go: 'due',
      text: `เตรียมเอกสารรับคืน ${soon90.length} ฉบับ ที่จะครบใน 90 วัน (${formatMoney(soon90Amt)}) — ติดตามหน่วยงานให้ตรวจรับ/คืนหนังสือตรงเวลา`,
    });
  if (pend.length && pools.length && !short.length && !unmatched.length)
    rec.push({
      rows: pend,
      lvl: 'good',
      go: 'pend',
      text: `ออกหนังสือให้งานที่รออยู่ ${pend.length} ฉบับได้เลย วงเงินพอ — หลังออกครบยังเหลือ ${formatMoney(left - need)}`,
    });
  if (byAg.length && byAg[0].share > 0.5)
    rec.push({
      rows: byAg[0].recs,
      lvl: 'info',
      go: 'ana',
      text: `กระจายงาน — ${String(byAg[0].key)} ถือ ${pc(byAg[0].share)} ของภาระค้ำ ควรเผื่อวงเงินสำรองไว้กรณีหน่วยงานนี้เลื่อนตรวจรับ`,
    });
  if (tot && rel6 > 0)
    rec.push({
      rows: [...sched.flatMap((m) => m.recs), ...pend],
      lvl: 'info',
      go: 'ov',
      text: `วางแผนรับงานใหม่ได้อีก ${formatMoney(left + rel6 - need)} ภายใน 6 เดือน (วงเงินเหลือ ${formatMoney(left)} + จะได้คืน ${formatMoney(rel6)} − งานที่รอ ${formatMoney(need)})`,
    });
  if (noAmt || issues)
    rec.push({
      rows: [...new Set(dataIssues(base).flatMap((i) => i.recs))],
      lvl: 'warn',
      go: 'due',
      text: `แก้ข้อมูลในทะเบียนก่อนตัดสินใจ — ${noAmt ? `เติมจำนวนเงินค้ำ ${noAmt} ฉบับ` : ''}${noAmt && issues ? ' และ' : ''}${issues ? ` แก้จุดที่ระบบตรวจพบ ${issues} รายการ` : ''} (ดูการ์ดตรวจสุขภาพข้อมูลท้ายแท็บต้องติดตาม)`,
    });
  if (pools.length && unmatched.length)
    rec.push({
      lvl: 'warn',
      rows: unmatched,
      text: 'ตรวจรหัสใช้ร่วมของงานรอออก ' + unmatched.length + ' ฉบับก่อนยืนยันวงเงินรายก้อน',
    });
  if (!rec.length) rec.push({ rows: base, lvl: 'good', text: 'ไม่มีเรื่องเร่งด่วน — คงการติดตามวันครบกำหนดตามปกติ' });

  return {
    facts,
    analysis: ana,
    recommendations: rec,
    active: act,
    waiting: pend,
    stuck,
    soon90,
    rel3,
    rel6,
    feeMo,
    exposure,
    byBank,
    byAg,
    poolInfo,
  };
}
