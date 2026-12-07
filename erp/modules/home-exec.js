import { periodRoute } from '../overview-period.js';
// The numbers of the overview page, in the order a reader needs them:
//   top     one period switch (the period also written in words) and up to five big answers in plain Thai:
//           money in − money out = what is left (for the period), who still owes us and what we still owe (today)
//   charts  at most two charts; the title of each chart is its conclusion, every bar carries its amount
//   detail  the remaining question cards, drawn only when the reader opens "ดูรายละเอียด" (see home.js)
// - Sums, comparisons and sentences come from erp/exec-data.js (unchanged) and erp/home-data.js (pure, tested);
//   this file only reads rows and draws.
// - Charts are plain HTML bars with the value written beside each bar: no legend, readable on a phone and on paper.
// - A block is shown only when its menu is visible. Every block loads and fails on its own.
import { h, icon, fmt, dbError, openModal } from '../core.js';
import { companyChip } from '../company-colour.js';
import { context, documentDate, dateKey, amount, poBaht } from '../chart-data.js';
import * as X from '../exec-data.js';
import { periodWords, netAnswer, payables, barMoney, splitSay, thaiDate } from '../home-data.js';
import { exactRow, barTips } from '../charts.js';

const PERIOD_KEY = 'erp-home-period';
const KINDS = [['month', 'เดือนนี้'], ['year', 'ปีนี้'], ['lastyear', 'ปีก่อน']];
const PO_WAITING = ['issued', 'sent', 'ordered', 'partial'];
const DEFAULT_COMPANIES = { 1: { id: 1, code: 'SEI' }, 2: { id: 2, code: 'BDS' }, 3: { id: 3, code: 'SH' }, 4: { id: 4, code: 'SWE' } };

/* ---------- rows: each table is read once per page view, on first use */
function sources(today) {
  const env = context({ today });
  const memo = new Map();
  const once = (key, run) => () => { if (!memo.has(key)) memo.set(key, run()); return memo.get(key); };
  const num = (v) => amount(v) ?? 0;
  return {
    // drafts, cancelled and deleted quotations are not "offered" money
    quotes: once('quotes', async () => (await env.rows('erp_quotations', 'doc_date,date_label,total',
      (q) => q.is('deleted_at', null).not('status', 'in', '(draft,cancelled)'))).map((r) => ({ d: documentDate(r), v: num(r.total) }))),
    invoices: once('invoices', () => env.rows('erp_invoices', 'doc_date,due_date,total,paid_amount,status', (q) => q.in('status', ['issued', 'partial', 'paid']))),
    // what customers still owe comes from the register of payments per job (the owner asked on 2026-12-06)
    incomeJobs: once('incomeJobs', () => env.rows('erp_income_jobs', 'total,received,job_no,item,agency,division,company_id', (q) => q.is('deleted_at', null))),
    receipts: once('receipts', async () => (await env.rows('erp_income_cash', 'doc_date,amount,job_no,item,agency')).map((r) => ({ d: r.doc_date, v: num(r.amount), code: r.job_no || '', title: r.item || '', party: r.agency || '' }))),
    expenses: once('expenses', async () => X.paidExpenseRows(await env.rows('erp_expenses', 'paid,paid_date,amount,vat_amount,doc_no,category,description,supplier:erp_suppliers(name)', q => q.eq('paid', true).not('paid_date', 'is', null)), r => ({ code: r.doc_no || '', category: r.category || '', title: r.description || '', party: r.supplier?.name || '' }))),
    // recorded but not paid yet: the same rows as the "ค้างจ่าย" card of the expenses page.
    // context() keeps one answer per table, so this second question to erp_expenses needs a context of its own.
    unpaid: once('unpaid', () => context({ today }).rows('erp_expenses', 'amount,vat_amount,doc_date,doc_no,company_id,category,description,supplier:erp_suppliers(name)', (q) => q.eq('paid', false))),
    companies: once('companies', () => env.rows('erp_company', 'code,color').catch(() => [])),
    orders: once('orders', async () => (await env.rows('erp_purchase_orders', 'status,total,currency,exchange_rate,expected_date,purchase_type',
      (q) => q.is('deleted_at', null).in('status', PO_WAITING))).map((r) => ({ status: r.status, baht: poBaht(r), due: r.expected_date || null, type: r.purchase_type || '' }))),
    jobs: once('jobs', async () => (await env.rows('erp_cost_reports', 'job_name,cost_date,net')).map((r) => ({ d: dateKey(r.cost_date), name: r.job_name, net: amount(r.net) }))),
  };
}

/* ---------- small pieces */
const splitMoney = (baht) => { const t = X.plainMoney(baht); const i = t.indexOf(' '); return [t.slice(0, i), t.slice(i + 1)]; };
const exact = (baht) => fmt.money(baht) + ' บาท';
const shortThaiDate = (ymd) => {
  const [y, m, d] = String(ymd || '').split('-').map(Number);
  return y && m && d ? `${d} ${X.MONTH_SHORT[m - 1]} ${String(y + 543).slice(-2)}` : '—';
};
const trendIcon = (dir) => icon(dir === 'up' || dir === 'new' ? 'trend-up' : dir === 'down' ? 'trend-down' : 'minus');
const wait = (w, hgt) => h('span', { class: 'skeleton', style: `display:inline-block;width:${w};height:${hgt}px` });

/** Horizontal bars: name, bar, value. values may be negative (drawn as a loss). */
function hbars(labels, values, { text, sub, hi = -1, tone = '', full }) {
  const max = Math.max(...values.map((v) => Math.abs(v)), 0) || 1;
  const list = h('div', { class: 'hbars', role: 'list' }, labels.map((name, i) => {
    const v = values[i] || 0;
    const pct = v ? Math.max((Math.abs(v) / max) * 100, 1.5) : 0;
    const row = h('div', { class: 'hbar' + (i === hi ? ' hi' : '') + (v < 0 ? ' neg' : '') + (i === hi && tone ? ' ' + tone : ''), role: 'listitem' },
      h('span', { class: 'hbar-name' }, name),
      h('span', { class: 'hbar-track', 'aria-hidden': 'true' }, h('i', { style: `width:${pct.toFixed(2)}%` })),
      h('span', { class: 'hbar-val' }, (v < 0 ? 'ขาดทุน ' : '') + text(Math.abs(v)), sub && sub(i) ? h('small', null, sub(i)) : null));
    // money bars are rounded: the full amount opens from the row by hover, tap or keyboard
    return full && v ? exactRow(row, [name, (v < 0 ? 'ขาดทุน ' : '') + full(Math.abs(v)), sub && sub(i)].filter(Boolean).join(' · ')) : row;
  }));
  return full ? barTips(list) : list;
}

/** Twelve months: columns on a wide card, rows on a narrow one (the CSS decides; the markup is the same). */
function mbars(labels, values, { text, hi = -1, future = [] }) {
  const max = Math.max(...values, 0) || 1;
  return barTips(h('div', { class: 'mbars', role: 'list' }, labels.map((name, i) => {
    const v = values[i] || 0;
    const pct = v ? Math.max((v / max) * 100, 1.5) : 0;
    const shown = future[i] ? '' : v ? text(v) : '–';
    const row = h('div', { class: 'mbar' + (i === hi ? ' hi' : '') + (future[i] ? ' future' : ''), role: 'listitem', title: future[i] ? `${name}: ยังไม่ถึง` : null },
      h('span', { class: 'mbar-val' }, shown),
      h('span', { class: 'mbar-track', 'aria-hidden': 'true', style: `--p:${pct.toFixed(2)}` }, h('i')),
      h('span', { class: 'mbar-name' }, name));
    return future[i] || !v ? row : exactRow(row, `${name} · ${exact(v)}`);   // a zero is already exact: no tab stop for it
  })));
}

const executiveMenus = {
  quotation: 'quotation/quotes',
  invoices: 'finance/invoices',
  income: 'finance/income-register',
  receipts: 'finance/income-register',
  expenses: 'finance/expenses',
  purchase: 'quotation-purchase/receive',
  cost: 'cost/history',
};
export const hasExecMenu = (visible) => Object.values(executiveMenus).some(visible);

/* ---------- the view */
/**
 * Builds the numbers of the overview. opts: { today: 'YYYY-MM-DD', visible(route) }.
 * → { top, charts, detailTopics, showDetail(host), stop() }
 *   top / charts: elements to place on the page (null when no menu of theirs is visible);
 *   detailTopics: what the detail cards are about, in words (empty: no detail card for this account);
 *   showDetail(host): draws the remaining question cards into host (and keeps them on the chosen period);
 *   stop(): no late answer draws into a page that is gone.
 */
export function mountExec({ today, visible }) {
  const show = Object.fromEntries(Object.entries(executiveMenus).map(([key, route]) => [key, visible(route)]));
  if (!Object.values(show).some(Boolean)) return { top: null, charts: null, detailTopics: [], showDetail() {}, stop() {} };
  let alive = true;
  let src = sources(today);
  const thisYear = Number(today.slice(0, 4));
  let kind = 'month', pickYear = null;
  try {
    const saved = JSON.parse(localStorage.getItem(PERIOD_KEY) || 'null');
    if (saved && ['month', 'year', 'lastyear', 'pick'].includes(saved.kind)) { kind = saved.kind; pickYear = Number.isInteger(saved.year) ? saved.year : null; }
    if (kind === 'pick' && !(pickYear < thisYear - 1)) kind = 'month';
  } catch {}

  /* --- period switch: one choice for every number and chart that depends on a period */
  const segButtons = KINDS.map(([k, label]) => h('button', { type: 'button', class: 'seg-btn', 'data-kind': k, onclick: () => choose(k, null) }, label));
  const yearSel = h('select', { class: 'input seg-year', 'aria-label': 'เลือกปีอื่น', onchange: () => { if (yearSel.value) choose('pick', Number(yearSel.value)); } },
    h('option', { value: '' }, 'เลือกปี…'));
  yearSel.hidden = true;
  // Older years are offered only when the data has them (this year and last year have their own buttons).
  async function fillYears() {
    const lists = await Promise.allSettled([show.quotation && src.quotes(), show.invoices && src.invoices(), show.receipts && src.receipts(),
      show.expenses && src.expenses(), show.cost && src.jobs()]);
    if (!alive) return;
    const years = new Set(kind === 'pick' && pickYear ? [pickYear] : []);
    for (const r of lists) if (r.status === 'fulfilled' && Array.isArray(r.value))
      for (const row of r.value) { const y = Number(String(row.d || row.doc_date || '').slice(0, 4)); if (y > 1990 && y < thisYear - 1) years.add(y); }
    const list = [...years].sort((a, b) => b - a);
    yearSel.replaceChildren(h('option', { value: '' }, 'เลือกปี…'), ...list.map((y) => h('option', { value: String(y) }, `ปี ${y + 543}`)));
    yearSel.hidden = !list.length;
    yearSel.value = kind === 'pick' ? String(pickYear) : '';
  }
  const now = h('p', { class: 'exec-period-now', role: 'status' });
  const flowTitle = h('h3', { class: 'ov-group-title' });
  const flowCards = h('div', { class: 'ov-cards' });
  const flowGroup = h('section', { class: 'ov-group' }, flowTitle, flowCards);
  const todayCards = h('div', { class: 'ov-cards' });
  const todayGroup = h('section', { class: 'ov-group' },
    h('h3', { class: 'ov-group-title' }, 'ยอดค้าง ณ วันนี้', h('span', { class: 'note' }, 'ไม่เปลี่ยนตามช่วงเวลาที่เลือก')), todayCards);
  const how = h('details', { class: 'ov-how' }, h('summary', null, icon('info', 'sm'), 'ตัวเลขเหล่านี้นับอย่างไร'), h('ul'));
  const chartGrid = h('div', { class: 'ov-chart-grid' });
  const chartHead = h('div', { class: 'section-head' }, h('h3', null, 'กราฟสรุป'), h('span', { class: 'note' }, 'หัวข้อของแต่ละกราฟคือข้อสรุป · ตัวเลขกำกับทุกแท่ง'));
  const top = h('div', { class: 'ov-top' },
    h('div', { class: 'exec-period ov-period', role: 'group', 'aria-label': 'ช่วงเวลาที่แสดง' },
      h('span', { class: 'exec-period-label' }, 'ดูตัวเลขของ'), h('div', { class: 'seg' }, segButtons), yearSel, now),
    h('div', { class: 'ov-answers' }, flowGroup, todayGroup), how);
  const charts = h('div', { class: 'ov-charts' }, chartHead, chartGrid);
  let detailHost = null;

  function choose(k, year) {
    kind = k; pickYear = year;
    try { localStorage.setItem(PERIOD_KEY, JSON.stringify({ kind, year: pickYear })); } catch {}
    draw();
  }
  const failed = (e) => h('div', { class: 'empty small' }, h('div', null, 'โหลดข้อมูลส่วนนี้ไม่สำเร็จ'), h('div', { class: 'dim' }, dbError(e)),
    h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn small', type: 'button', onclick: () => { src = sources(today); drawToday(); draw(); } }, 'ลองใหม่')));

  const asOf = `ยอด ณ วันที่ ${thaiDate(today)}`;

  async function cashDialog(kind, label, ico, to, period, snapshot) {
    const isToday = kind === 'owed' || kind === 'owe';
    const rangeText = isToday ? asOf : periodWords(period, today).range;
    const badgeText = isToday ? 'ณ วันนี้' : period.short;
    const initTone = kind === 'in' ? 'ok' : kind === 'out' || kind === 'owe' ? 'warn' : 'info';
    const modal = openModal({ title: `${label} · ${rangeText}`, size: `ov-modal tone-${initTone}` });
    const headTitle = modal.box.querySelector('.modal-head h3');
    if (headTitle) {
      headTitle.replaceChildren(h('span', { class: 'ov-modal-head-main' },
        h('span', { class: 'ov-modal-ico', 'aria-hidden': 'true' }, icon(ico)),
        h('span', { class: 'ov-modal-head-text' },
          h('span', { class: 'ov-modal-title' }, label),
          h('span', { class: 'ov-modal-period-badge' }, badgeText))));
    }
    modal.body.classList.add('ov-modal-body', 'cash-detail');
    modal.foot.append(h('button', { class: 'btn', type: 'button', onclick: modal.close }, 'ปิด'));
    if (visible(to)) {
      modal.foot.append(h('a', { class: 'btn primary', href: '#/' + to, onclick: () => modal.close() }, 'เปิดหน้าเต็ม', icon('arrow', 'sm')));
    }

    const renderLoading = () => {
      modal.body.setAttribute('aria-busy', 'true');
      const skelSummary = h('div', { class: 'ov-modal-summary' },
        h('div', { class: 'ov-modal-range' }, wait('210px', 14)),
        h('div', { class: 'ov-modal-total-row' }, wait('180px', 32), wait('92px', 24)));
      const skelScroll = kind === 'net'
        ? h('div', { class: 'ov-modal-scroll ov-modal-padded' },
          h('div', { class: 'ov-eq-skel' }, [0, 1, 2].map(() => h('div', { class: 'ov-eq-box' }, wait('60%', 14), wait('85%', 22), wait('50%', 12)))),
          h('div', { class: 'ov-ratio' }, wait('55%', 15), wait('100%', 18), wait('100%', 18)))
        : kind === 'owed'
        ? h('div', { class: 'ov-modal-scroll' },
          h('div', { class: 'ov-tx-list' }, [0, 1, 2].map(() => h('div', { class: 'ov-tx-row ov-tx-job ov-tx-skel' },
            h('div', { class: 'ov-tx-main' }, wait('110px', 18), wait('86%', 16), wait('54%', 13)),
            wait('108px', 20),
            h('div', { class: 'ov-job-foot' }, wait('65%', 12), wait('100%', 5))))))
        : h('div', { class: 'ov-modal-scroll' },
          h('div', { class: 'ov-tx-list' }, [0, 1, 2].map(() => h('div', { class: 'ov-tx-row ov-tx-skel' },
            wait('58px', 14),
            h('div', { class: 'ov-tx-main' }, wait('72px', 18), wait('88%', 16), wait('56%', 13)),
            wait('92px', 16)))));
      modal.body.replaceChildren(skelSummary, skelScroll);
    };

    const summaryHead = ({ baht, countText, subText, extra }) => h('div', { class: 'ov-modal-summary' },
      h('p', { class: 'ov-modal-range' }, icon('calendar', 'sm'), h('span', null, rangeText)),
      h('div', { class: 'ov-modal-total-row' },
        h('strong', { class: 'ov-modal-total' },
          baht < 0 ? h('small', { class: 'pre' }, 'ติดลบ') : null,
          fmt.money(Math.abs(baht)),
          h('small', null, 'บาท')),
        countText ? h('span', { class: 'ov-modal-count' }, countText) : null),
      subText ? h('p', { class: 'ov-modal-sub' }, subText) : null,
      extra || null);

    const noteBox = (titleText, subText) => h('div', { class: 'ov-modal-note', role: 'note' },
      h('span', { class: 'ov-modal-note-ico', 'aria-hidden': 'true' }, icon('info')),
      h('div', { class: 'ov-modal-note-body' },
        h('strong', { class: 'ov-modal-note-title' }, titleText),
        subText ? h('span', { class: 'ov-modal-note-sub' }, subText) : null));

    const emptyState = (subText, titleText = 'ยังไม่มีรายการในช่วงนี้') => h('div', { class: 'ov-modal-empty' },
      h('span', { class: 'ov-modal-empty-ico', 'aria-hidden': 'true' }, icon('inbox')),
      h('strong', { class: 'ov-modal-empty-title' }, titleText),
      subText ? h('p', { class: 'ov-modal-empty-sub' }, subText) : null);

    const companyMap = (list) => {
      const byId = new Map((list || []).map((c) => [Number(c.id), c]));
      return (id) => byId.get(Number(id)) || DEFAULT_COMPANIES[Number(id)] || null;
    };

    const pagedList = (totalLen, unit, drawRow) => {
      const list = h('ol', { class: 'ov-tx-list cash-detail-list' });
      const moreNote = h('span', { class: 'ov-modal-more-note' });
      const moreBtn = h('button', { class: 'btn subtle small', type: 'button' }, 'ดูเพิ่ม');
      const moreWrap = h('div', { class: 'ov-modal-more' }, moreNote, moreBtn);
      let offset = 0;
      const appendPage = () => {
        const end = Math.min(offset + 100, totalLen);
        for (let i = offset; i < end; i++) list.append(drawRow(i));
        offset = end;
        moreNote.textContent = `แสดงแล้ว ${X.count(offset)} จาก ${X.count(totalLen)} ${unit}`;
        moreWrap.hidden = offset >= totalLen;
      };
      moreBtn.onclick = appendPage;
      appendPage();
      return [list, moreWrap];
    };

    async function load() {
      renderLoading();
      try {
        if (kind === 'owed') {
          const [all, companies] = await Promise.all([snapshot.incomeJobs(), snapshot.companies()]);
          if (!modal.box.isConnected) return;
          modal.body.setAttribute('aria-busy', 'false');
          const coOf = companyMap(companies);
          let out = 0, unpriced = 0;
          const rows = [];
          const byCompany = new Map();
          for (const r of all) {
            if (r.total == null) { unpriced++; continue; }
            const totalSat = X.satang(r.total), paidSat = X.satang(r.received), leftSat = totalSat - paidSat;
            if (leftSat > 0) {
              out += leftSat;
              rows.push({ r, totalSat, paidSat, leftSat });
              const cid = Number(r.company_id) || 0;
              const prev = byCompany.get(cid) || { co: coOf(cid), satang: 0, count: 0 };
              prev.satang += leftSat;
              prev.count++;
              byCompany.set(cid, prev);
            }
          }
          rows.sort((a, b) => b.leftSat - a.leftSat || b.totalSat - a.totalSat
            || String(a.r.job_no || '').localeCompare(String(b.r.job_no || ''), 'th', { numeric: true }));
          modal.box.className = 'modal ov-modal tone-' + (rows.length ? 'info' : 'ok');

          const coGroups = [...byCompany.values()].sort((a, b) => b.satang - a.satang);
          const coSummary = coGroups.length ? h('div', { class: 'ov-co-strip', role: 'list', 'aria-label': 'สรุปยอดค้างตามบริษัท' },
            coGroups.map((g) => h('span', {
              class: 'ov-co-pill', role: 'listitem',
              title: `${g.co?.code || 'ไม่ระบุ'} · ${X.count(g.count)} งาน · คงค้าง ${exact(g.satang / 100)}`,
            },
            g.co ? companyChip(g.co) : h('span', { class: 'ov-tx-cat' }, 'ไม่ระบุ'),
            h('strong', { class: 'ov-co-amt' }, fmt.money(g.satang / 100)),
            h('small', { class: 'ov-co-cnt' }, `${X.count(g.count)} งาน`)))) : null;

          const scroll = h('div', { class: 'ov-modal-scroll' });
          if (!rows.length) {
            scroll.append(h('div', { class: 'ov-modal-pad-box' },
              emptyState('เมื่อมีงานในทะเบียนรับเงินตามงานที่ยังรับชำระไม่ครบ รายการจะแสดงที่นี่', 'ตอนนี้ไม่มีลูกค้าค้างจ่าย')));
          } else {
            scroll.append(...pagedList(rows.length, 'งาน', (i) => {
              const { r, totalSat, paidSat, leftSat } = rows[i];
              const code = String(r.job_no || '').trim();
              const mainText = String(r.item || '').trim() || code || 'ไม่ระบุชื่องาน';
              const showCode = code && code !== mainText;
              const co = coOf(r.company_id);
              const tags = [
                showCode ? h('span', { class: 'ov-tx-chip' }, code) : null,
                co ? companyChip(co) : null,
              ].filter(Boolean);
              const party = [r.agency, r.division].map((s) => String(s || '').trim()).filter(Boolean).join(' · ');
              const paidClamped = Math.max(0, paidSat);
              const rawPct = totalSat > 0 ? (paidClamped / totalSat) * 100 : 0;
              const pctVal = paidClamped <= 0 ? 0 : Math.min(99.9, Math.max(0.1, Math.round(rawPct * 10) / 10));
              const barW = paidClamped <= 0 ? 0 : Math.max(2, Math.min(99.5, rawPct));
              return h('li', { class: 'ov-tx-row ov-tx-job' },
                h('div', { class: 'ov-tx-main' },
                  tags.length ? h('div', { class: 'ov-tx-tags' }, tags) : null,
                  h('div', { class: 'ov-tx-title', title: mainText }, mainText),
                  party ? h('div', { class: 'ov-tx-sub' }, party) : null),
                h('div', { class: 'ov-tx-amt ov-job-due' },
                  h('span', { class: 'ov-tx-amt-lbl' }, 'คงค้าง'),
                  h('div', null, h('span', { class: 'ov-tx-num' }, fmt.money(leftSat / 100)), h('small', null, 'บาท'))),
                h('div', { class: 'ov-job-foot' },
                  h('div', { class: 'ov-job-meta' },
                    h('span', { class: 'ov-job-facts' },
                      'ยอดเต็ม ', h('b', null, fmt.money(totalSat / 100)),
                      ' · รับแล้ว ', h('b', null, fmt.money(paidSat / 100)), ' บาท'),
                    h('span', { class: 'ov-job-pct' + (paidClamped > 0 ? ' has-paid' : '') }, `จ่ายแล้ว ${X.decimal(pctVal)}%`)),
                  h('div', {
                    class: 'ov-job-bar', role: 'progressbar',
                    'aria-label': 'สัดส่วนที่จ่ายแล้ว', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pctVal),
                  }, h('i', { style: `width:${barW.toFixed(2)}%` }))));
            }));
          }
          if (unpriced > 0) {
            scroll.append(h('div', { class: 'ov-modal-pad-box' },
              noteBox(`มีงานที่ยังไม่ระบุราคาทั้งหมด ${X.count(unpriced)} งาน`,
                'ไม่รวมในยอดคงค้างนี้ สามารถตรวจสอบได้ในหน้าทะเบียนรับเงินตามงาน')));
          }
          modal.body.replaceChildren(
            summaryHead({ baht: out / 100, countText: `${X.count(rows.length)} งาน`, extra: coSummary }),
            scroll);
          return;
        }

        if (kind === 'owe') {
          const [all, companies] = await Promise.all([snapshot.unpaid(), snapshot.companies()]);
          if (!modal.box.isConnected) return;
          modal.body.setAttribute('aria-busy', 'false');
          const coOf = companyMap(companies);
          const sum = payables(all);
          const rows = all.map((r) => {
            const vatSat = X.satang(r.vat_amount);
            const grossSat = X.satang(r.amount) + vatSat;
            const due = r.due_date ? String(r.due_date).slice(0, 10) : '';
            const doc = r.doc_date ? String(r.doc_date).slice(0, 10) : '';
            const sortDate = due || doc;
            const late = Boolean(due && due < today);
            return { r, vatSat, grossSat, due, doc, sortDate, late };
          }).sort((a, b) => {
            if (a.late !== b.late) return a.late ? -1 : 1;
            if (Boolean(a.sortDate) !== Boolean(b.sortDate)) return a.sortDate ? -1 : 1;
            return a.sortDate.localeCompare(b.sortDate)
              || String(a.r.doc_no || '').localeCompare(String(b.r.doc_no || ''), 'th', { numeric: true });
          });
          const lateCount = rows.filter((x) => x.late).length;
          modal.box.className = 'modal ov-modal tone-' + (!sum.count ? 'ok' : lateCount ? 'danger' : 'warn');

          const scroll = h('div', { class: 'ov-modal-scroll' });
          if (!rows.length) {
            scroll.append(h('div', { class: 'ov-modal-pad-box' },
              emptyState('เมื่อมีค่าใช้จ่ายที่บันทึกไว้แต่ยังไม่ได้ชำระ รายการจะแสดงที่นี่', 'ตอนนี้ไม่มีค่าใช้จ่ายค้างจ่าย')));
          } else {
            scroll.append(...pagedList(rows.length, 'รายการ', (i) => {
              const { r, vatSat, grossSat, due, doc, late } = rows[i];
              const code = String(r.doc_no || '').trim();
              const mainText = String(r.description || '').trim() || code || 'ไม่ระบุรายการ';
              const showCode = code && code !== mainText;
              const co = coOf(r.company_id);
              const tags = [
                showCode ? h('span', { class: 'ov-tx-chip' }, code) : null,
                co ? companyChip(co) : null,
                r.category ? h('span', { class: 'ov-tx-cat' }, r.category) : null,
                late ? h('span', { class: 'ov-tx-late' }, 'เลยกำหนด') : null,
              ].filter(Boolean);
              const party = String(r.supplier?.name || '').trim();
              return h('li', { class: 'ov-tx-row' + (late ? ' is-late' : '') },
                h('div', { class: 'ov-tx-date-col' },
                  doc ? h('time', { class: 'ov-tx-date', datetime: doc }, shortThaiDate(doc))
                    : h('span', { class: 'ov-tx-date' }, '—'),
                  due ? h('time', { class: 'ov-tx-due' + (late ? ' is-late' : ''), datetime: due }, 'ครบ ' + shortThaiDate(due)) : null),
                h('div', { class: 'ov-tx-main' },
                  tags.length ? h('div', { class: 'ov-tx-tags' }, tags) : null,
                  h('div', { class: 'ov-tx-title', title: mainText }, mainText),
                  party ? h('div', { class: 'ov-tx-sub' }, party) : null),
                h('div', { class: 'ov-tx-amt' },
                  h('div', null, h('span', { class: 'ov-tx-num' }, fmt.money(grossSat / 100)), h('small', null, 'บาท')),
                  vatSat > 0 ? h('div', { class: 'ov-tx-vat' }, `รวม VAT ${fmt.money(vatSat / 100)}`) : null));
            }));
          }
          modal.body.replaceChildren(
            summaryHead({
              baht: sum.baht,
              countText: `${X.count(sum.count)} รายการ`,
              subText: lateCount ? `เลยกำหนดชำระแล้ว ${X.count(lateCount)} รายการ` : null,
            }),
            scroll);
          return;
        }

        if (kind === 'net') {
          const [income, expenses] = await Promise.all([snapshot.receipts(), snapshot.expenses()]);
          if (!modal.box.isConnected) return;
          modal.body.setAttribute('aria-busy', 'false');
          const inSum = X.sumRange(income, period.from, period.to);
          const outSum = X.sumRange(expenses, period.from, period.to);
          const net = netAnswer(income, expenses, period);
          const tone = net.baht > 0 ? 'ok' : net.baht < 0 ? 'danger' : 'info';
          modal.box.className = 'modal ov-modal tone-' + tone;

          const eqBox = (cls, boxIco, boxLbl, bahtVal, meta, signed = false) => h('div', { class: 'ov-eq-box ' + cls },
            h('span', { class: 'ov-eq-lbl' }, icon(boxIco, 'sm'), h('span', null, boxLbl)),
            h('strong', { class: 'ov-eq-val' }, (signed && bahtVal < 0 ? '−' : '') + fmt.money(Math.abs(bahtVal)), h('small', null, 'บาท')),
            h('span', { class: 'ov-eq-meta' }, meta));

          const eq = h('div', { class: 'ov-eq', role: 'group', 'aria-label': 'สมการเงินเข้าลบเงินออกเท่ากับเหลือ' },
            eqBox('is-in', 'download', 'เงินเข้า', inSum.baht, `${X.count(inSum.count)} รายการ`),
            h('span', { class: 'ov-eq-op', 'aria-hidden': 'true' }, '−'),
            eqBox('is-out', 'upload', 'เงินออก', outSum.baht, `${X.count(outSum.count)} รายการ`),
            h('span', { class: 'ov-eq-op', 'aria-hidden': 'true' }, '='),
            eqBox('is-net' + (net.baht > 0 ? ' is-pos' : net.baht < 0 ? ' is-neg' : ''), 'money', 'เหลือ', net.baht,
              !net.any ? 'ยังไม่มีรายการ' : net.baht > 0 ? 'เงินเข้ามากกว่า' : net.baht < 0 ? 'เงินออกมากกว่า' : 'เท่ากันพอดี', true));

          let ratioBlock;
          if (!inSum.count && !outSum.count) {
            ratioBlock = emptyState('เมื่อมีรายการรับเงินหรือจ่ายค่าใช้จ่ายในช่วงนี้ แถบสัดส่วนเปรียบเทียบจะแสดงที่นี่');
          } else {
            const maxBaht = Math.max(inSum.baht, outSum.baht, 0) || 1;
            const inPct = inSum.baht > 0 ? Math.max((inSum.baht / maxBaht) * 100, 2) : 0;
            const outPct = outSum.baht > 0 ? Math.max((outSum.baht / maxBaht) * 100, 2) : 0;
            let ratioSay;
            if (inSum.baht > 0 && outSum.baht > 0) {
              const pctOfIn = (outSum.baht / inSum.baht) * 100;
              ratioSay = outSum.baht <= inSum.baht
                ? `เงินออกคิดเป็น ${X.decimal(pctOfIn)}% ของเงินเข้า · คงเหลือ ${X.decimal(Math.max(0, 100 - pctOfIn))}%`
                : `เงินออกมากกว่าเงินเข้า ${exact(outSum.baht - inSum.baht)} (${X.decimal(pctOfIn)}% ของเงินเข้า)`;
            } else if (inSum.baht > 0) {
              ratioSay = 'มีเฉพาะเงินเข้า ยังไม่มีเงินออกในช่วงนี้';
            } else if (outSum.baht > 0) {
              ratioSay = 'มีเฉพาะเงินออก ยังไม่มีเงินเข้าในช่วงนี้';
            } else {
              ratioSay = 'ยอดเงินเข้าและเงินออกเป็น 0.00 บาท';
            }
            const ratioRow = (cls, name, pct, val) => h('div', { class: 'ov-ratio-row ' + cls },
              h('span', { class: 'ov-ratio-name' }, name),
              h('span', { class: 'ov-ratio-track', 'aria-hidden': 'true' }, h('i', { style: `width:${pct.toFixed(2)}%` })),
              h('span', { class: 'ov-ratio-val' }, exact(val)));
            ratioBlock = h('div', { class: 'ov-ratio' },
              h('div', { class: 'ov-ratio-head' },
                h('strong', { class: 'ov-ratio-title' }, 'สัดส่วนเงินเข้าเทียบเงินออก'),
                h('span', { class: 'ov-ratio-say' }, ratioSay)),
              ratioRow('is-in', 'เงินเข้า', inPct, inSum.baht),
              ratioRow('is-out', 'เงินออก', outPct, outSum.baht));
          }

          modal.body.replaceChildren(
            summaryHead({
              baht: net.baht,
              countText: `รวม ${X.count(inSum.count + outSum.count)} รายการ`,
              subText: `${net.say} · ${net.before}`,
            }),
            h('div', { class: 'ov-modal-scroll ov-modal-padded' },
              eq,
              ratioBlock,
              noteBox('วิธีคำนวณยอดเหลือของช่วงเวลานี้', HOW.net[1])));
          return;
        }

        const all = await (kind === 'in' ? snapshot.receipts() : snapshot.expenses());
        if (!modal.box.isConnected) return;
        modal.body.setAttribute('aria-busy', 'false');
        const sum = X.sumRange(all, period.from, period.to);
        const rows = all.filter((r) => r.d && r.d >= period.from && r.d < period.to).sort((a, b) => b.d.localeCompare(a.d));
        const scroll = h('div', { class: 'ov-modal-scroll' });

        if (!rows.length) {
          scroll.append(h('div', { class: 'ov-modal-pad-box' },
            emptyState(kind === 'in' ? 'เมื่อมีการบันทึกรับเงินตามงานในช่วงเวลานี้ รายการจะแสดงที่นี่'
              : 'เมื่อมีค่าใช้จ่ายที่ชำระแล้วในช่วงเวลานี้ รายการจะแสดงที่นี่')));
        } else {
          scroll.append(...pagedList(rows.length, 'รายการ', (i) => {
            const row = rows[i];
            const mainText = row.title || row.code || 'ไม่ระบุรายการ';
            const showCode = row.code && row.code !== mainText;
            const tags = [
              showCode ? h('span', { class: 'ov-tx-chip' }, row.code) : null,
              row.category ? h('span', { class: 'ov-tx-cat' }, row.category) : null,
            ].filter(Boolean);
            return h('li', { class: 'ov-tx-row' },
              h('time', { class: 'ov-tx-date', datetime: row.d }, shortThaiDate(row.d)),
              h('div', { class: 'ov-tx-main' },
                tags.length ? h('div', { class: 'ov-tx-tags' }, tags) : null,
                h('div', { class: 'ov-tx-title', title: mainText }, mainText),
                row.party ? h('div', { class: 'ov-tx-sub' }, row.party) : null),
              h('div', { class: 'ov-tx-amt' }, h('span', { class: 'ov-tx-num' }, fmt.money(row.v)), h('small', null, 'บาท')));
          }));
        }

        if (kind === 'in') {
          const undated = all.filter((r) => !r.d);
          if (undated.length) {
            const undatedBaht = undated.reduce((n, r) => n + X.satang(r.v), 0) / 100;
            scroll.append(h('div', { class: 'ov-modal-pad-box' },
              noteBox(
                `เงินรับที่ยังไม่ทราบวันที่ ${X.count(undated.length)} รายการ · รวม ${exact(undatedBaht)}`,
                'แยกจากยอดรวมในช่วงเวลานี้ เนื่องจากยังไม่ระบุวันที่รับเงินในทะเบียน')));
          }
        }

        modal.body.replaceChildren(
          summaryHead({ baht: sum.baht, countText: `${X.count(sum.count)} รายการ` }),
          scroll);
      } catch (e) {
        if (!modal.box.isConnected) return;
        modal.body.setAttribute('aria-busy', 'false');
        modal.body.replaceChildren(h('div', { class: 'ov-modal-scroll ov-modal-padded' },
          h('div', { class: 'alert err', role: 'alert' }, icon('alert'), h('span', null, 'โหลดรายการไม่สำเร็จ · ' + dbError(e))),
          h('div', null, h('button', { class: 'btn small', type: 'button', onclick: load }, 'ลองใหม่'))));
      }
    }

    const primaryBtn = modal.foot.querySelector('.btn.primary');
    if (primaryBtn) primaryBtn.focus(); else modal.focusFirst();
    await load();
  }
  /* --- one big answer: the name of the number, the number, one sentence that says what it is, and what it is compared with.
         load(period) → { baht, say, cmp?: compare() result, note?: plain words in place of a comparison } */
  function answer({ kind: name, label, ico, to, load }, period) {
    const value = h('span', { class: 'ov-card-value' }, wait('120px', 30));
    const say = h('span', { class: 'ov-card-say' }, wait('85%', 14));
    const cmp = h('span', { class: 'ov-card-cmp' }, ' ');
    const snapshot = src, drill = ['in', 'out', 'net', 'owed', 'owe'].includes(name);
    const action=drill?{type:'button','aria-haspopup':'dialog',onclick:()=>cashDialog(name,label,ico,to,period,snapshot)}:{href:'#/'+to};
    const card = h(drill?'button':'a', { class: 'ov-card', dataset: { answer: name }, ...action },
      h('span', { class: 'ov-card-label' }, h('span', { class: 'ov-card-ico', 'aria-hidden': 'true' }, icon(ico)), h('span', null, label)),
      value, say, cmp, h('span', { class: 'ov-card-go' }, 'ดูรายการ', icon('arrow', 'sm')));
    load(period).then((res) => {
      if (!alive || !card.isConnected) return;
      const [n, u] = splitMoney(Math.abs(res.baht));
      value.replaceChildren(...[res.baht < 0 ? h('small', { class: 'pre' }, 'ติดลบ') : null, n, h('small', null, u)].filter(Boolean));
      value.title = (res.baht < 0 ? 'ติดลบ ' : '') + exact(Math.abs(res.baht));
      card.classList.toggle('neg', res.baht < 0);
      say.textContent = res.say;
      if (res.cmp) {
        cmp.className = 'ov-card-cmp ' + (res.cmp.tone || 'flat');
        cmp.replaceChildren(...[res.cmp.dir === 'none' ? null : trendIcon(res.cmp.dir), h('span', null, res.cmp.text), res.cmp.word ? h('b', null, res.cmp.word) : null].filter(Boolean));
      } else {
        cmp.className = 'ov-card-cmp flat';
        cmp.replaceChildren(h('span', null, res.note || ''));
      }
    }).catch((e) => {
      if (!alive || !card.isConnected) return;
      console.warn('home: ' + label, e);
      value.textContent = '—';
      say.textContent = 'โหลดไม่สำเร็จ: ' + dbError(e);
      cmp.textContent = '';
    });
    return card;
  }
  const pair = (rows, period, mode) => {
    const sum = X.sumRange(rows, period.from, period.to), prev = X.sumRange(rows, period.prevFrom, period.prevTo);
    return { sum, cmp: X.compare(sum.baht, prev.baht, period.prevPhrase, mode) };
  };
  const invoicedRows = async () => (await src.invoices()).map((r) => ({ d: r.doc_date, v: amount(r.total) ?? 0 }));
  const links = (list) => list.filter((l) => l && visible(l[1])).map(([label, to], i) => h('a', { class: 'exec-link' + (i ? ' quiet' : ''), href: '#/' + to }, label, i ? null : icon('arrow')));

  /* --- a chart of the page: topic, the conclusion as its title, bars with their amounts, one line on how to read it */
  function chart({ area, symbol, topic, caption, list, emptyText, load }, period) {
    const title = h('h3', { class: 'ov-chart-title' }, wait('70%', 22));
    const sub = h('p', { class: 'ov-chart-sub' });
    const body = h('div', { class: 'exec-body', 'aria-busy': 'true' });
    const box = h('section', { class: 'card exec-card ov-chart', dataset: { area, chart: area } },
      h('p', { class: 'ov-chart-topic' }, h('span', { class: 'question-symbol', 'aria-hidden': 'true' }, icon(symbol)), topic),
      title, sub, body, h('div', { class: 'exec-foot' }, links(list)));
    load(period).then((res) => {
      if (!alive || !box.isConnected) return;
      body.setAttribute('aria-busy', 'false');
      const [head, rest] = splitSay(res.story.say);
      title.textContent = head;
      sub.textContent = rest;
      if (res.story.empty) { body.replaceChildren(h('div', { class: 'exec-empty' }, icon('chart'), h('span', null, emptyText))); return; }
      body.replaceChildren(...[
        res.chart,
        h('p', { class: 'exec-note' }, h('span', null, caption)),
        res.story.note ? h('p', { class: 'exec-note' }, icon('info'), h('span', null, res.story.note)) : null,
        res.story.more ? h('p', { class: 'exec-note' }, h('span', null, res.story.more)) : null,
      ].filter(Boolean));
    }).catch((e) => {
      if (!alive || !box.isConnected) return;
      console.warn('home: ' + topic, e);
      body.setAttribute('aria-busy', 'false');
      title.textContent = topic;
      body.replaceChildren(failed(e));
    });
    return box;
  }

  /* --- a detail card (behind "ดูรายละเอียด"): one question, one sentence, one chart */
  function card({ q, how: howTo, list, emptyText, load, area, symbol }, period) {
    const say = h('p', { class: 'exec-say' }, wait('70%', 18));
    const body = h('div', { class: 'exec-body', 'aria-busy': 'true' });
    const foot = h('div', { class: 'exec-foot' }, links(list),
      h('details', { class: 'exec-how' }, h('summary', null, 'อ่านกราฟนี้อย่างไร'), h('p', null, howTo)));
    const box = h('section', { class: 'card exec-card', dataset: { area } },
      h('h3', { class: 'exec-q' }, h('span', { class: 'question-symbol', 'aria-hidden': 'true' }, icon(symbol)), q), say, body, foot);
    load(period).then((res) => {
      if (!alive || !box.isConnected) return;
      body.setAttribute('aria-busy', 'false');
      say.textContent = res.story.say;
      say.className = 'exec-say' + (res.story.tone ? ' ' + res.story.tone : '');
      if (res.story.empty) { body.replaceChildren(h('div', { class: 'exec-empty' }, icon('chart'), h('span', null, emptyText))); return; }
      body.replaceChildren(...[
        res.chart,
        res.story.note ? h('p', { class: 'exec-note' }, icon('info'), h('span', null, res.story.note)) : null,
      ].filter(Boolean));
    }).catch((e) => {
      if (!alive || !box.isConnected) return;
      console.warn('home: ' + q, e);
      body.setAttribute('aria-busy', 'false');
      say.textContent = '';
      body.replaceChildren(failed(e));
    });
    return box;
  }

  /* --- today's balances: they do not follow the period, so they are drawn once */
  function drawToday() {
    const cards = [];
    if (show.income) cards.push(answer({
      kind: 'owed', label: 'ลูกค้ายังค้างจ่ายเรา', ico: 'users', to: 'finance/income-register',
      load: async () => {
        let out = 0, n = 0;
        for (const r of await src.incomeJobs()) {
          if (r.total == null) continue;
          const left = X.satang(r.total) - X.satang(r.received);
          if (left > 0) { out += left; n++; }
        }
        return { baht: out / 100, say: n ? `งานที่ลูกค้ายังจ่ายไม่ครบ ${X.count(n)} งาน` : 'ตอนนี้ไม่มีลูกค้าค้างจ่าย', note: asOf };
      },
    }));
    if (show.expenses) cards.push(answer({
      kind: 'owe', label: 'เรายังต้องจ่าย', ico: 'clock', to: 'finance/expenses/unpaid',
      load: async () => {
        const sum = payables(await src.unpaid());
        return { baht: sum.baht, say: sum.count ? `ค่าใช้จ่ายที่บันทึกไว้แต่ยังไม่ได้จ่าย ${X.count(sum.count)} รายการ` : 'ตอนนี้ไม่มีค่าใช้จ่ายค้างจ่าย', note: asOf };
      },
    }));
    todayCards.replaceChildren(...cards);
    todayCards.style.setProperty('--n', String(cards.length || 1));
    todayGroup.hidden = !cards.length;
    return cards.length;
  }

  const HOW = {
    in: ['เงินเข้า', 'ยอดในทะเบียนรับเงินตามงาน นับตามวันที่รับเงินจริง'],
    out: ['เงินออก', 'ค่าใช้จ่ายที่จ่ายแล้ว นับตามวันที่จ่าย รวมภาษีมูลค่าเพิ่ม · ยังไม่รวมใบสั่งซื้อที่ยังไม่ได้บันทึกเป็นค่าใช้จ่าย'],
    net: ['เหลือ', 'เงินเข้า ลบ เงินออก ของช่วงเวลาที่เลือก · ไม่ใช่ยอดเงินในบัญชีธนาคาร'],
    invoiced: ['ออกใบแจ้งหนี้', 'ยอดใบแจ้งหนี้ที่ออกแล้ว รวมภาษีมูลค่าเพิ่ม นับตามวันที่ออก'],
    quoted: ['เสนอราคา', 'ยอดใบเสนอราคา ไม่นับฉบับร่างและที่ยกเลิก นับตามวันที่ของใบเสนอราคา'],
    owed: ['ลูกค้ายังค้างจ่ายเรา', 'ราคาทั้งหมดของแต่ละงานในทะเบียนรับเงินตามงาน หักยอดที่ลูกค้าจ่ายมาแล้ว ทุกปีงบ'],
    owe: ['เรายังต้องจ่าย', 'ค่าใช้จ่ายที่บันทึกแล้วแต่ยังไม่ได้ทำเครื่องหมายว่าจ่าย รวมภาษีมูลค่าเพิ่ม · ยังไม่รวมใบสั่งซื้อที่ยังไม่ได้บันทึกเป็นค่าใช้จ่าย'],
  };

  function draw() {
    const period = X.makePeriod(kind, today, pickYear);
    for (const b of segButtons) { const on = b.dataset.kind === kind; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    yearSel.value = kind === 'pick' ? String(period.year) : '';
    yearSel.classList.toggle('on', kind === 'pick');
    const words = periodWords(period, today);
    now.replaceChildren(h('b', null, period.short), ` ${words.range} · ${words.versus}`);

    /* the answers of the period: money in − money out = what is left */
    const cards = [];
    if (show.receipts) cards.push(answer({
      kind: 'in', label: 'เงินเข้า', ico: 'download', to: periodRoute('finance/income-register', period),
      load: async (p) => { const r = pair(await src.receipts(), p); return { baht: r.sum.baht, cmp: r.cmp, say: r.sum.count ? `ลูกค้าจ่ายเงินให้เราแล้ว ${X.count(r.sum.count)} รายการ` : 'ยังไม่มีเงินเข้าในช่วงนี้' }; },
    }, period));
    if (show.expenses) cards.push(answer({
      kind: 'out', label: 'เงินออก', ico: 'upload', to: periodRoute('finance/expenses', period),
      load: async (p) => { const r = pair(await src.expenses(), p, 'expense'); return { baht: r.sum.baht, cmp: r.cmp, say: r.sum.count ? `เราจ่ายค่าใช้จ่ายไปแล้ว ${X.count(r.sum.count)} รายการ` : 'ยังไม่มีการจ่ายเงินในช่วงนี้' }; },
    }, period));
    const equation = show.receipts && show.expenses;
    if (equation) cards.push(answer({
      kind: 'net', label: 'เหลือ', ico: 'money', to: !visible('finance/profit') ? periodRoute('finance/income-register', period)
        : 'finance/profit/monthly' + (period.year >= thisYear - 5 ? '/' + period.year : ''),   // the monthly table offers the last six years
      load: async (p) => { const net = netAnswer(await src.receipts(), await src.expenses(), p); return { baht: net.baht, say: net.say, note: net.before }; },
    }, period));
    // accounts without the money menus still get the number of their own work
    if (show.invoices && !show.receipts) cards.push(answer({
      kind: 'invoiced', label: 'ออกใบแจ้งหนี้', ico: 'money', to: periodRoute('finance/invoices', period),
      load: async (p) => { const r = pair(await invoicedRows(), p); return { baht: r.sum.baht, cmp: r.cmp, say: r.sum.count ? `ใบแจ้งหนี้ที่ออกให้ลูกค้า ${X.count(r.sum.count)} ใบ` : 'ยังไม่มีใบแจ้งหนี้ในช่วงนี้' }; },
    }, period));
    if (!cards.length && show.quotation) cards.push(answer({
      kind: 'quoted', label: 'เสนอราคา', ico: 'quote', to: periodRoute('quotation/quotes', period),
      load: async (p) => { const r = pair(await src.quotes(), p); return { baht: r.sum.baht, cmp: r.cmp, say: r.sum.count ? `ใบเสนอราคาที่ส่งให้ลูกค้า ${X.count(r.sum.count)} ใบ` : 'ยังไม่มีใบเสนอราคาในช่วงนี้' }; },
    }, period));
    flowTitle.textContent = (equation ? 'เงินเข้า–ออกของ' : 'ตัวเลขของ') + period.short;
    flowCards.classList.toggle('eq', equation && cards.length === 3);
    flowCards.style.setProperty('--n', String(cards.length || 1));
    flowCards.replaceChildren(...cards);
    flowGroup.hidden = !cards.length;
    const shown = [...cards.map((c) => c.dataset.answer), ...[...todayCards.children].map((c) => c.dataset.answer)];
    how.lastElementChild.replaceChildren(...shown.map((k) => h('li', null, h('b', null, HOW[k][0]), ' — ' + HOW[k][1])));
    how.hidden = !shown.length;

    /* the chart: sales offered per month */
    const list = [];
    if (show.quotation) list.push(chart({
      area: 'quotation', symbol: 'quote', topic: 'ใบเสนอราคาแต่ละเดือน',
      caption: 'แท่งยาวกว่าคือเดือนที่เสนอราคามากกว่า · ตัวเลขเป็นบาท · ' + (period.kind === 'month' ? 'แท่งสีเข้มคือเดือนนี้' : 'แท่งสีเข้มคือเดือนที่ยอดสูงสุด'),
      list: [['ดูรายการที่เสนอราคาในช่วงนี้', periodRoute('quotation/quotes', period)],
        ['ดูใบเสนอราคาทั้งหมดของปีที่เลือก', `quotation/quotes/year/${period.year}`]],
      emptyText: 'ยังไม่มีใบเสนอราคาในช่วง 12 เดือนนี้ เมื่อสร้างใบเสนอราคาแล้ว กราฟจะแสดงที่นี่',
      load: async (p) => {
        const story = X.quoteStory(await src.quotes(), p, today);
        return { story, chart: mbars(story.labels, story.values, { text: barMoney, hi: story.hi, future: story.future }) };
      },
    }, period));
    // the profit-per-job chart was removed from the overview (owner, 2026-12-06); it stays on the cost and profit pages
    charts.hidden = !list.length;
    chartGrid.replaceChildren(...list);
    drawDetail(period);
  }

  /* --- behind "ดูรายละเอียด": billed against received and spent, how long customers owe, purchase orders still waiting */
  const detailTopics = [show.invoices && show.receipts && show.expenses && 'เงินเข้า–ออกเทียบกับยอดวางบิล', show.invoices && visible('finance/receipts') && 'ลูกค้าค้างจ่ายนานแค่ไหน (ตามใบแจ้งหนี้)', show.purchase && 'ใบสั่งซื้อที่รอของ'].filter(Boolean);
  function drawDetail(period) {
    if (!detailHost) return;
    const cards = [];
    if (show.invoices && show.receipts && show.expenses) cards.push(card({
      area: 'finance', symbol: 'trend-up',
      q: 'วางบิลลูกค้าไปเท่าไร เก็บเงินได้เท่าไร จ่ายไปเท่าไร',
      how: 'แท่งยาวคือยอดมาก เทียบแท่ง “รับเงินแล้ว” กับ “จ่ายค่าใช้จ่าย” เพื่อดูว่าเงินเข้ามากกว่าเงินออกหรือไม่ ค่าใช้จ่ายนับเฉพาะที่จ่ายแล้วตามวันที่จ่าย รวม VAT ไม่รวมยอดใบสั่งซื้อ',
      list: [['ดูรายการรับเงินในช่วงนี้', periodRoute('finance/income-register', period)], ['ดูรายการจ่ายในช่วงนี้', periodRoute('finance/expenses', period)], ['ดูใบแจ้งหนี้ในช่วงนี้', periodRoute('finance/invoices', period)]],
      emptyText: 'ช่วงนี้ยังไม่มีใบแจ้งหนี้ การรับเงิน หรือค่าใช้จ่าย เมื่อบันทึกแล้ว กราฟจะแสดงที่นี่',
      load: async (p) => {
        const story = X.cashStory(await invoicedRows(), await src.receipts(), await src.expenses(), p);
        return { story, chart: hbars(story.labels, story.values, { text: X.plainMoney, full: exact, hi: story.hi, sub: (i) => `${X.count(story.counts[i])} รายการ` }) };
      },
    }, period));
    if (show.invoices && visible('finance/receipts')) cards.push(card({
      area: 'finance', symbol: 'money',
      q: 'ลูกค้าค้างจ่ายนานแค่ไหน (ตามใบแจ้งหนี้)',
      how: 'แต่ละแท่งคือยอดที่ลูกค้ายังไม่จ่าย แยกตามจำนวนวันที่เลยกำหนดชำระ ใบที่ไม่กำหนดวันครบแสดงแยกออกมาและไม่นับว่าเกินกำหนด ตัวเลขนี้เป็นยอด ณ วันนี้ ไม่ขึ้นกับช่วงเวลาที่เลือก',
      list: [['ดูรายการลูกหนี้ค้างชำระ', 'finance/invoices']],
      emptyText: 'เมื่อออกใบแจ้งหนี้แล้วลูกค้ายังไม่จ่าย ยอดค้างจะแสดงที่นี่ แยกตามจำนวนวันที่เลยกำหนด',
      load: async () => {
        const story = X.agingStory((await src.invoices()).filter((r) => r.status !== 'paid')
          .map((r) => ({ due: r.due_date, out: (X.satang(r.total) - X.satang(r.paid_amount)) / 100 })), today);
        return { story, chart: hbars(story.labels, story.values, { text: X.plainMoney, full: exact, hi: story.hi, tone: story.hi === 4 ? 'danger' : 'warn', sub: (i) => (story.counts[i] ? `${X.count(story.counts[i])} ใบ` : '') }) };
      },
    }, period));
    if (show.purchase) cards.push(card({
      area: 'purchase', symbol: 'cart',
      q: 'ใบสั่งซื้อที่ยังรอของ ค้างอยู่ขั้นตอนไหน',
      how: 'แต่ละแท่งคือจำนวนใบสั่งซื้อที่ยังรับของไม่ครบ แยกตามขั้นตอนที่ค้างอยู่ ตัวเลขนี้เป็นสถานะ ณ วันนี้ ไม่ขึ้นกับช่วงเวลาที่เลือก',
      list: [['รอรับของในประเทศ', 'quotation-purchase/domestic-receive/waiting/year/all'], ['รอรับของต่างประเทศ', 'quotation-purchase/import-receive/waiting/year/all']],
      emptyText: 'เมื่อออกใบสั่งซื้อแล้ว ใบที่ยังรับของไม่ครบจะแสดงที่นี่',
      load: async () => {
        const story = X.poStory(await src.orders(), today);
        return { story, chart: hbars(story.labels, story.values, { text: (v) => `${X.count(v)} ใบ`, hi: story.hi, sub: (i) => story.subs[i] }) };
      },
    }, period));
    detailHost.replaceChildren(...cards);
  }

  drawToday();
  draw();
  fillYears();
  return {
    top, charts, detailTopics,
    showDetail(host) { detailHost = host; drawDetail(X.makePeriod(kind, today, pickYear)); },
    stop() { alive = false; },
  };
}
