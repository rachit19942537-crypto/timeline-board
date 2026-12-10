import { cardPeek, peekKpis } from '../card-peek.js';
import { statusMenu, flashStatus } from '../status-menu.js';
import { reliefRing } from '../chart-depth.js';
// Company costs (การเงิน → ค่าใช้จ่ายบริษัท): the monthly cost register, read for a boss in a few seconds.
// Route: finance/company-costs[/<tab>/<year>/<company|all>/<group|all>/<category|all>/<item>] (links of the chatbot).
// Numbers come from erp/company-cost-data.js only; pictures and colours of groups and categories from
// erp/company-cost-icons.js. Rights are the database's: a category this account may not read (salary) never arrives.
import { sb, h, icon, user, can, fmt, openForm, confirmBox, pageHeader, toast, dbError, loadingBox } from '../core.js';
import { months } from '../report-values.js';
import { plainMoney } from '../exec-data.js';
import {
  cents, totalCost, groupCosts, donationUsed, costSummary, costChartRows, csvCell, companySpend, previousMonthChange,
  yearComparison, lastMonthWithData, monthlyTotals, monthStats, shares, categoryTotals, donationTotals,
} from '../company-cost-data.js';
import { ICON_PATHS, groupIcon, groupTone, categoryIcon } from '../company-cost-icons.js';

import { prepareChartPrint, chartColour, chartColumns, counted, svg } from './purchase-history-charts.js';
import { coloursFor } from '../chart-palette.js';
import { hasNegative, signedAmountsNote, donutParts, shortBaht } from '../purchase-history-data.js';
import { companyColours } from '../company-colour.js';

const base = 'finance/company-costs';
const TABS = [
  ['overview', 'ภาพรวม', 'chart'],
  ['detail', 'แยกตามหมวด', 'folder'],
  ['entries', 'รายการและแก้ไข', 'edit'],
  ['donations', 'บริจาค', 'heart'],
  ['settings', 'ตั้งค่าหมวดและสิทธิ์', 'settings'],
];
const tabLabel = (id) => TABS.find((t) => t[0] === id)?.[1] || '';
const PAGE_SIZE = 40;
const STALE_MS = 5 * 60 * 1000;   // coming back to the page later than this reads the register again
const style = new URL('./company-costs.css', import.meta.url).href;
const SVG_NS = 'http://www.w3.org/2000/svg';

/* ------------------------------------------------------------ small pieces */
const baht = (satang) => fmt.money(satang / 100);                      // 1,234.56
const words = (satang) => plainMoney(satang / 100);                    // 1.2 ล้านบาท · 850,000 บาท
const percent = (n) => fmt.num(n, 1) + '%';
const unique = (xs) => [...new Set(xs)].sort();
const sorted = (rows) => rows.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'th'));
const blank = (v) => v === null || v === undefined || v === '';
/** '12.4 ล้านบาท' → ['12.4', 'ล้านบาท'] for a big figure with a small unit. */
const split = (text) => { const i = text.lastIndexOf(' '); return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i + 1)]; };

/** The picture of a group or a category, drawn like icon() of core.js; core's own icons are used where one exists. */
function costIcon(name, cls = '') {
  if (!ICON_PATHS[name]) return icon(name, cls);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', cls ? 'icon ' + cls : 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = ICON_PATHS[name];
  return svg;
}
/** Icon on the pale colour of its group. Decorative: the name always stands beside it. */
const tile = (name, tone, size = '') => h('span', { class: `cc-tile cc-tone-${tone}${size ? ' ' + size : ''}`, 'aria-hidden': 'true' }, costIcon(name));
const note = (text, cls = '') => h('p', { class: 'cc-note' + (cls ? ' ' + cls : '') }, text);
const empty = (title, text = '', action = null) => h('div', { class: 'cc-empty' },
  icon('inbox'), h('b', null, title), text ? h('span', null, text) : null, action);

function button(label, action, { primary = false, danger = false, small = false, ico = '', ghost = false, title = '', k = '' } = {}) {
  const el = h('button', {
    type: 'button', title: title || null, 'data-k': k || null,
    class: 'btn' + (primary ? ' primary' : '') + (danger ? ' danger' : '') + (small ? ' small' : '') + (ghost ? ' ghost' : ''),
    onclick: async () => {
      if (el.disabled) return;
      el.disabled = true;
      try { await action(); } catch (e) { toast(dbError(e), 'error'); } finally { el.disabled = false; }
    },
  }, ico ? icon(ico, 'sm') : null, label);
  return el;
}

async function run(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
/** Every row of a table, 1,000 at a time (the API returns no more per request). */
async function loadRows(table, columns, key, apply = (q) => q) {
  const rows = [];
  for (let start = 0; ; start += 1000) {
    const page = await run(apply(sb.from(table).select(columns)).order(key).range(start, start + 999));
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}
function download(filename, headers, rows) {
  const data = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿', data], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: filename + '.csv' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Insert, or update the copy that was opened (someone else's later save is not overwritten). */
async function store(table, row, values, pk = 'id') {
  const query = row
    ? sb.from(table).update(values).eq(pk, row[pk]).eq('updated_at', row.updated_at)
    : sb.from(table).insert(values);
  const result = await run(query.select(pk));
  if (result.length !== 1) throw Error('ข้อมูลถูกแก้ไขหรือสิทธิ์เปลี่ยน กรุณาเปิดรายการล่าสุด');
}

/**
 * A table. columns: [{ label, num, cls }]; rows: [{ cells: [...], cls, head }] (head: a full-width heading row);
 * foot: cells of the total row. stack: on a phone every row becomes a small card with the column names as labels.
 */
function tableOf(columns, rows, { foot = null, stack = false, cls = '', label = '' } = {}) {
  const cellClass = (c) => [c.num ? 'cc-num' : '', c.cls || ''].filter(Boolean).join(' ') || null;
  const body = rows.map((r) => r.head
    ? h('tr', { class: 'cc-group-row ' + (r.cls || '') }, h('th', { colspan: columns.length, scope: 'colgroup' }, r.head))
    : h('tr', { class: r.cls || null }, r.cells.map((v, i) => h(i === 0 && r.rowHead ? 'th' : 'td', {
      class: cellClass(columns[i]), 'data-label': columns[i].label || null, scope: i === 0 && r.rowHead ? 'row' : null,
    }, v))));
  return h('div', { class: 'cc-scroll', tabindex: stack ? null : 0, role: stack ? null : 'region', 'aria-label': stack ? null : label || 'ตาราง เลื่อนแนวนอนได้' },
    h('table', { class: 'cc-table' + (stack ? ' cc-stack' : '') + (cls ? ' ' + cls : '') },
      h('thead', null, h('tr', null, columns.map((c) => h('th', { scope: 'col', class: cellClass(c) }, c.label)))),
      h('tbody', null, body),
      foot ? h('tfoot', null, h('tr', null, foot.map((v, i) => h(i === 0 ? 'th' : 'td', { class: cellClass(columns[i]), scope: i === 0 ? 'row' : null, 'data-label': columns[i].label || null }, v)))) : null));
}

// One read of the register per visit. Tabs, filters and drill-downs only redraw from these rows; a save, the
// refresh button or another account reads again. reference / access / users are read when their tab first opens.
let cache = null;

export async function mountCompanyCosts(root, ctx) {
  if (!document.querySelector('link[href="' + style + '"]')) document.head.append(h('link', { rel: 'stylesheet', href: style }));
  const me = user();
  const admin = me.role === 'admin', write = can('write');
  const tabs = TABS.filter(([id]) => id !== 'settings' || admin);
  const [requested, yearParam, companyParam, groupParam, catParam, itemParam] = ctx.params || [];
  const state = {
    view: tabs.some(([id]) => id === requested) ? requested : 'overview',
    year: Number(yearParam) || 0,
    company: companyParam === 'all' ? '' : companyParam || '',
    group: groupParam === 'all' ? '' : groupParam || '',
    category: catParam === 'all' ? '' : catParam || '',
    item: itemParam || '',
    page: 0,
    search: '',
  };
  const currentYear = Number(fmt.today().slice(0, 4)) + 543;
  const box = h('div', { class: 'cc' });
  root.replaceChildren(box);
  let alive = true, revision = 0, preparePrint = () => {};

  const path = (over = {}) => {
    const s = { ...state, ...over };
    return '#/' + [base, s.view, s.year, s.company || 'all', s.group || 'all',
      ...(s.category || s.item ? [s.category || 'all'] : []), ...(s.item ? [s.item] : [])]
      .map((v, i) => (i ? encodeURIComponent(v) : v)).join('/');
  };
  /** Change what is shown without leaving the page: the address follows (Back works), the rows are not read again. */
  function go(over) {
    Object.assign(state, over);
    if (!('page' in over)) state.page = 0;
    const url = path();
    if (location.hash !== url) history.pushState(null, '', url);
    draw();
  }
  /** A link that is also an address: plain click redraws here, a new-tab click opens the same view. */
  const link = (over, attrs, ...kids) => h('a', {
    href: path(over), ...attrs,
    onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(over); },
  }, kids);

  /* ------------------------------------------------------------ data */
  async function read() {
    const [groups, cats, entries, donations] = await Promise.all([
      loadRows('erp_cost_groups', '*', 'code'),
      loadRows('erp_cost_categories', '*', 'code'),
      loadRows('erp_cost_entries', 'id,category_code,year_be,month,company_code,item,supplier,amount,note,updated_at', 'id', (q) => q.is('deleted_at', null)),
      loadRows('erp_cost_donations', 'id,year_be,company_code,estimate,general,education,reported_remaining,note,updated_at', 'id', (q) => q.is('deleted_at', null)),
    ]);
    return { userId: me.id, at: new Date(), groups: sorted(groups), cats: sorted(cats), entries, donations, reference: null, access: null, users: null };
  }
  /** The rows only one tab needs: read once, when that tab is first opened. */
  async function extras() {
    if (state.view === 'donations' && !cache.reference)
      cache.reference = await loadRows('erp_cost_donation_reference', 'source_row,source_key,cells', 'source_row');
    if (state.view === 'settings' && admin && !cache.access) {
      const [access, users] = await Promise.all([
        run(sb.from('erp_cost_access').select('user_id,category_code,allowed,updated_at').order('user_id')),
        loadRows('erp_users', 'id,name,role', 'id', (q) => q.eq('active', true)),
      ]);
      cache.access = access;
      cache.users = users;
    }
  }
  /** Read the register again (after a save, or when asked) and redraw. The page stays on screen meanwhile. */
  async function reload() {
    const seq = ++revision;
    box.setAttribute('aria-busy', 'true');
    try {
      const fresh = await read();
      if (!alive || seq !== revision) return;
      cache = fresh;
      await extras();
      if (alive && seq === revision) draw();
    } finally {
      box.removeAttribute('aria-busy');
    }
  }
  async function first() {
    const seq = ++revision;
    box.replaceChildren();
    loadingBox(box);
    try {
      if (!cache || cache.userId !== me.id || Date.now() - cache.at > STALE_MS) cache = await read();
      if (!alive || seq !== revision) return;
      await extras();
      if (alive && seq === revision) draw();
    } catch (e) {
      if (alive && seq === revision) box.replaceChildren(note(dbError(e)), button('ลองใหม่', first, { ico: 'refresh' }));
    }
  }

  /* ------------------------------------------------------------ names, pictures */
  const groupOf = (code) => cache.groups.find((g) => g.code === code);
  const catOf = (code) => cache.cats.find((c) => c.code === code);
  const groupName = (code) => groupOf(code)?.name || code;
  const categoryName = (code) => catOf(code)?.name || '(ไม่มีสิทธิ์ดู)';   // e.g. a link to salary opened without the right
  const toneOfCategory = (code) => groupTone(catOf(code)?.group_code);
  const groupTile = (code, size) => tile(groupIcon(code), groupTone(code), size);
  const categoryTile = (code, size) => tile(categoryIcon(code), toneOfCategory(code), size);
  /** Icon tile + name: the one way a group or a category is written on these screens. */
  const groupLabel = (code, size = 'sm') => h('span', { class: 'cc-name' }, groupTile(code, size), h('span', null, groupName(code)));
  const categoryLabel = (code, size = 'sm') => h('span', { class: 'cc-name' }, categoryTile(code, size), h('span', null, categoryName(code)));

  /* ------------------------------------------------------------ forms */
  async function form(title, tableName, row, fields, defaults = {}, extra = {}, pk = 'id', more = undefined) {
    const values = Object.fromEntries(fields.map((f) => [f.key, row?.[f.key] ?? defaults[f.key] ?? null]));
    const result = await openForm({
      title, fields, values, wide: true, extra: more,
      onSubmit: async (vals) => {
        const patch = { ...vals };
        if ('company_code' in patch) patch.company_code = patch.company_code.trim().toUpperCase();
        if (!row) Object.assign(patch, extra);
        await store(tableName, row, patch, pk);
      },
    });
    if (result) { toast('บันทึกแล้ว'); await reload(); }
  }
  const yearField = { key: 'year_be', label: 'ปี พ.ศ.', type: 'number', required: true, min: 2400, max: 2799, step: 1 };
  const companies = () => unique([...cache.entries, ...cache.donations].map((r) => r.company_code));
  const companyField = () => ({ key: 'company_code', label: 'บริษัท', required: true, placeholder: 'เช่น SEI', maxlength: 20,
    help: companies().length ? 'ที่มีในทะเบียน: ' + companies().join(', ') : 'ชื่อย่อบริษัท ระบบเก็บเป็นตัวพิมพ์ใหญ่' });

  function editEntry(row = null) {
    const choices = cache.cats.filter((c) => c.code !== 'donations'
      && (c.code === row?.category_code || (!c.hidden && !groupOf(c.group_code)?.hidden)));
    const fields = [
      yearField,
      { key: 'month', label: 'เดือน', type: 'select', required: true, options: months.map((m, i) => ({ value: i + 1, label: m })) },
      companyField(),
      { key: 'category_code', label: 'หมวด', type: 'select', required: true,
        options: choices.map((c) => ({ value: c.code, label: groupName(c.group_code) + ' › ' + c.name })) },
      { key: 'item', label: 'รายการ', required: true, placeholder: 'เช่น ค่าไฟฟ้า' },
      { key: 'supplier', label: 'ผู้ขาย / บริการ', placeholder: 'ไม่บังคับ' },
      { key: 'amount', label: 'ยอด (บาท)', type: 'money', required: true },
      { key: 'note', label: 'หมายเหตุ', type: 'textarea' },
    ];
    return form(row ? 'แก้ไขยอดรายเดือน' : 'เพิ่มยอดรายเดือน', 'erp_cost_entries', row, fields,
      { year_be: state.year, month: Number(fmt.today().slice(5, 7)), company_code: state.company, category_code: state.category },
      { id: crypto.randomUUID() }, 'id',
      (host, api) => {
        // the picture of the chosen category, beside the list (a native list cannot draw one in its rows)
        const select = api.field('category_code');
        if (!select) return;
        const seen = h('div', { class: 'cc-picked', 'aria-live': 'polite' });
        const show = () => {
          const c = catOf(select.value);
          seen.replaceChildren(...(c ? [categoryTile(c.code), h('span', null, h('b', null, c.name), h('small', null, 'กลุ่ม ' + groupName(c.group_code)))] : []));
          seen.hidden = !c;
        };
        select.closest('.field')?.append(seen);
        select.addEventListener('change', show);
        show();
      });
  }
  function editDonation(row = null) {
    return form(row ? 'แก้ไขยอดบริจาค' : 'เพิ่มยอดบริจาคประจำปี', 'erp_cost_donations', row, [
      yearField, companyField(),
      ...[['estimate', 'ประมาณการ'], ['general', 'บริจาคทั่วไป'], ['education', 'การศึกษาและกีฬา'], ['reported_remaining', 'คงเหลือตามเอกสาร']]
        .map(([key, label]) => ({ key, label: label + ' (บาท)', type: 'money' })),
      { key: 'note', label: 'หมายเหตุ', type: 'textarea' },
    ], { year_be: state.year, company_code: state.company }, { id: crypto.randomUUID() });
  }
  /** Take a row out of the register. It is kept (deleted_at) and can be put back from "รายการที่ลบแล้ว". */
  async function remove(table, row, what) {
    const ok = await confirmBox(`ลบ “${what}” ออกจากทะเบียน?\nยอดรวมจะไม่นับรายการนี้อีก · กู้คืนได้ที่ “รายการที่ลบแล้ว” ท้ายหน้านี้`,
      { danger: true, okText: 'ลบ', title: 'ลบรายการ' });
    if (!ok) return;
    const saved = await run(sb.from(table).update({ deleted_at: new Date().toISOString() }).eq('id', row.id).eq('updated_at', row.updated_at).select('id'));
    if (saved.length !== 1) throw Error('ข้อมูลถูกแก้ไขหรือสิทธิ์เปลี่ยน กรุณาเปิดรายการล่าสุด');
    toast('ลบแล้ว');
    await reload();
  }
  /** "รายการที่ลบแล้ว": read only when opened; each row can be put back. */
  function trash(table, columns, describe) {
    const body = h('div', { class: 'cc-trash-body' });
    const fill = async () => {
      body.replaceChildren(note('กำลังโหลด…'));
      try {
        const rows = await run(sb.from(table).select(columns).eq('year_be', state.year).not('deleted_at', 'is', null).order('deleted_at', { ascending: false }).limit(200));
        const shown = rows.filter((r) => !state.company || r.company_code === state.company);
        body.replaceChildren(shown.length
          ? h('ul', { class: 'cc-trash-list' }, shown.map((r) => h('li', null, h('span', null, describe(r)),
            h('small', null, 'ลบเมื่อ ' + fmt.dateTime(r.deleted_at)),
            button('กู้คืน', async () => {
              const saved = await run(sb.from(table).update({ deleted_at: null }).eq('id', r.id).eq('updated_at', r.updated_at).select('id'));
              if (saved.length !== 1) throw Error('ข้อมูลถูกแก้ไขหรือสิทธิ์เปลี่ยน กรุณาเปิดรายการล่าสุด');
              toast('กู้คืนแล้ว');
              await reload();
            }, { small: true }))))
          : note('ไม่มีรายการที่ลบในปี ' + state.year + (state.company ? ' ของ ' + state.company : '')));
      } catch (e) {
        body.replaceChildren(note(dbError(e)));
      }
    };
    return h('details', { class: 'cc-trash', ontoggle: (e) => { if (e.target.open) fill(); } },
      h('summary', null, icon('trash', 'sm'), 'รายการที่ลบแล้ว (ปี ' + state.year + ')'), body);
  }

  /* ------------------------------------------------------------ ภาพรวม */
  const folded=new Set();
  function overview(s) {
    const { cats } = cache;
    const focusGroup = state.group ? groupOf(state.group) : null;
    const focusCat = state.category ? catOf(state.category) : null;
    const inFocus = (r) => (!focusCat || r.category_code === focusCat.code)
      && (!focusGroup || catOf(r.category_code)?.group_code === focusGroup.code);
    const rows = s.current.filter(inFocus);
    // annual donations belong to the whole, to their group and to their own category — not to another category
    const donationCat = catOf('donations');
    const visibleGifts = !donationCat || (focusCat && focusCat.code !== 'donations') || (focusGroup && donationCat.group_code !== focusGroup.code)
      ? [] : s.donated;
    const gifts=visibleGifts.reduce((n,r)=>n+donationUsed(r),0);
    const monthly = totalCost(rows), total = monthly + gifts;
    const monthsOf = monthlyTotals(rows), stat = monthStats(monthsOf);
    const what = focusCat ? 'หมวด ' + focusCat.name : focusGroup ? 'กลุ่ม ' + focusGroup.name : '';
    const who = state.company || 'ทุกบริษัท';

    if (!rows.length && !gifts) {
      return [focusLine(), h('section', { class: 'card' }, empty(
        `ยังไม่มีค่าใช้จ่าย${what ? 'ของ' + what : ''} ปี ${state.year} (${who})`,
        'เลือกปีหรือบริษัทอื่นด้านบน' + (write ? ' หรือเพิ่มยอดรายเดือน' : ''),
        write ? button('เพิ่มยอดรายเดือน', () => editEntry(), { primary: true, ico: 'plus' }) : null))];
    }

    // --- answer 2: against last year, only what both years have, over the same months
    const through = lastMonthWithData(cache.entries.filter(inFocus), state.year, state.company) || 12;
    const cmp = yearComparison(cache.entries.filter(inFocus), state.year, state.company, through);
    const span = through < 12 ? `${months[0]}–${months[through - 1]}` : 'ทั้งปี';
    const names = (codes) => codes.map(categoryName).join(', ');
    let cmpValue, cmpHint, cmpTone = '', cmpIcon = 'minus';
    if (!cmp.comparable) {
      cmpValue = h('div', { class: 'kpi-value cc-answer-text' }, 'เทียบไม่ได้');
      cmpHint = cmp.onlyCurrent.length
        ? `ปี ${state.year - 1} ไม่มีข้อมูลของหมวดที่ใช้ในปีนี้`
        : `ยังไม่มีข้อมูลรายเดือนของปี ${state.year - 1}`;
    } else {
      const [n, unit] = split(words(Math.abs(cmp.diff)));
      cmpTone = cmp.diff > 0 ? ' warn' : cmp.diff < 0 ? ' ok' : '';
      cmpIcon = cmp.diff > 0 ? 'trend-up' : cmp.diff < 0 ? 'trend-down' : 'minus';
      cmpValue = h('div', { class: 'kpi-value' }, cmp.diff === 0 ? 'เท่าเดิม' : [h('span', { class: 'cc-answer-lead' }, cmp.diff > 0 ? 'มากขึ้น' : 'น้อยลง'), ' ', n, h('small', null, unit)]);
      cmpHint = (cmp.percent === null || cmp.diff === 0 ? '' : `${cmp.diff > 0 ? '+' : '−'}${fmt.num(Math.abs(cmp.percent), 1)}% · `)
        + `เทียบ ${span} ของ ${cmp.categories.length} หมวดที่มีข้อมูลทั้งสองปี`
        + (cmp.onlyCurrent.length ? ` · ไม่นับ ${names(cmp.onlyCurrent)} (ปีก่อนไม่มีข้อมูล)` : '')
        + (cmp.onlyPrior.length ? ` · ไม่นับ ${names(cmp.onlyPrior)} (ปีนี้ไม่มีข้อมูล)` : '');
    }

    // --- the parts of the selection: groups → categories of a group → items of a category
    const totals = categoryTotals(rows);
    let parts, partWord, pick = null;
    if (focusCat) {
      partWord = 'รายการ';
      const items = groupCosts(rows, (r) => r.item).map(([name, amount]) => ({
        key: name, name, icon: categoryIcon(focusCat.code), tone: toneOfCategory(focusCat.code), amount }));
      if(gifts)items.push({key:null,name:'บริจาครายปี',gift:true,icon:'money',tone:'sky',amount:gifts});
      parts=shares(items);
      pick = (p) => p.gift?go({view:'donations'}):go({ view: 'entries', item: p.key });
    } else if (focusGroup) {
      partWord = 'หมวด';
      parts = shares(cats.filter((c) => c.group_code === focusGroup.code).map((c) => ({
        key: c.code, name: c.name, icon: categoryIcon(c.code), tone: groupTone(focusGroup.code),
        amount: (totals.get(c.code)?.amount || 0) + (c.code === 'donations' ? gifts : 0),
        has: totals.has(c.code) || (c.code === 'donations' && s.donated.length > 0) })).filter((p) => p.has));
      pick = (p) => (p.key === 'donations' ? go({ view: 'donations', group: '', category: '', item: '' }) : go({ category: p.key }));
    } else {
      partWord = 'กลุ่ม';
      parts = shares(s.byGroup.filter((g) => g.count || g.donationCount).map((g) => ({
        key: g.code, name: g.name, icon: groupIcon(g.code), tone: groupTone(g.code), amount: g.current + (g.donated || 0) })));
      pick = (p) => go({ group: p.key, category: '', item: '' });
    }
    const signedParts=hasNegative(parts.map(p=>p.amount));
    const top = parts[0];

    const [,bigUnit] = split(words(total));
    const answers = peekKpis(h('div', { class: 'kpi-grid cc-answers' },
      h('div', { class: 'kpi cc-answer-main' },
        h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon('money')), `ปี ${state.year} จ่ายไปแล้ว` + (what ? ` · ${what}` : '')),
        h('div', { class: 'kpi-value' }, counted(total,v=>fmt.num(v/(bigUnit==='ล้านบาท'?1e8:100),bigUnit==='ล้านบาท'?1:0).replace(/\.0$/,'')), h('small', null, bigUnit)),
        h('div', { class: 'kpi-hint' }, baht(total) + ' บาท'
          + (gifts && monthly ? ` · รายเดือน ${words(monthly)} + บริจาค ${words(gifts)}` : gifts ? ' · ยอดบริจาครายปี' : '')
          + (through < 12 && monthly ? ` · มีข้อมูลถึง ${months[through - 1]}` : ''))),
      h('div', { class: 'kpi' + cmpTone },
        h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon(cmpIcon)), `เทียบกับปี ${state.year - 1}`),
        cmpValue, h('div', { class: 'kpi-hint' }, cmpHint)),
      h('div', { class: 'kpi' },
        h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon('flag')), `${partWord}ที่จ่ายมากที่สุด`),
        top ? h('div', { class: 'kpi-value cc-answer-name' }, tile(top.icon, top.tone), h('span', null, top.name)) : h('div', { class: 'kpi-value cc-answer-text' }, 'ยังไม่มี'),
        h('div', { class: 'kpi-hint' }, top ? words(top.amount)+(signedParts?'':` · ${percent(top.share)} ของ${what || 'ทั้งหมด'}`) : '')),
      h('div', { class: 'kpi' },
        h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon('calendar')), 'เดือนที่จ่ายสูงสุด'),
        stat.peakIndex < 0
          ? h('div', { class: 'kpi-value cc-answer-text' }, 'ไม่มียอดรายเดือน')
          : h('div', { class: 'kpi-value' }, months[stat.peakIndex], h('small', null, words(stat.peak))),
        h('div', { class: 'kpi-hint' }, stat.filled ? `เฉลี่ยเดือนละ ${words(stat.average)} จาก ${stat.filled} เดือนที่มีข้อมูล` : 'ยอดบริจาคเป็นยอดรายปี ไม่แยกเดือน'))), index=>({
        facts:[['ปี',state.year],['บริษัท',who],['ขอบเขต',what || 'ทุกหมวด']],
        rows:index===3 ? months.map((name,i)=>[name,monthsOf[i] == null ? 'ไม่มีข้อมูล' : words(monthsOf[i])]) :
          (index===2 ? parts.slice(0,1) : parts).map(p=>[p.name,words(p.amount)]),
        onAll:index===2 && top ? ()=>pick(top) : ()=>go({view:'entries'})
      }));

    // --- chart 1: who takes the money
    const say1 = !top ? 'ยังไม่มียอดให้แบ่งสัดส่วน'
      : signedParts ? signedAmountsNote : parts.length === 1 ? `ทั้งหมดเป็น “${top.name}”: ${words(top.amount)}`
        : `“${top.name}” คือ${partWord}ที่จ่ายมากที่สุด: ${words(top.amount)} หรือ ${percent(top.share)} ของ${what || 'ทั้งปี'}`;
    const drillWord = focusCat ? 'เปิดรายการนี้' : focusGroup ? 'ดูรายการในหมวดนี้' : 'ดูหมวดในกลุ่มนี้';
    function panel(key,symbol,title,summary,...body) {
      const el=h('details',{class:'card cc-chart',open:!folded.has(key)},
        h('summary',{'data-k':'chart-'+key},tile(symbol,'sky'),h('span',null,h('strong',null,title),h('small',null,summary)),
          h('span',{class:'cc-chevron','aria-hidden':'true'},'⌄')),
        h('div',{class:'cc-chart-body'},body));
      cardPeek(el.querySelector('summary'), () => ({
        title, value:summary, detail:'ปี '+state.year, original:true, actionLabel:el.open ? 'ย่อกราฟ' : 'เปิดกราฟ',
        rows:key==='monthly' ? months.map((name,i)=>[name,monthsOf[i]==null ? 'ไม่มีข้อมูล' : words(monthsOf[i])]) :
          (key==='companies' ? companies : parts).map(p=>[p.name,words(p.amount)])
      }));
      el.ontoggle=()=>{if(el.isConnected){if(el.open)folded.delete(key);else folded.add(key);}};
      return el;
    }
    function breakdown(label,groups,select,action,colour,signed=hasNegative(groups.map(p=>p.amount))) {
      const slices=signed?[]:donutParts(groups.map(p=>p.amount));
      const peak=Math.max(1,...groups.map(p=>Math.abs(p.amount)));
      const sum=groups.reduce((n,p)=>n+p.amount,0);
      const ring=svg('svg',{viewBox:'0 0 120 120',role:'group','aria-label':label});
      const list=h('ol',{class:'cc-bars','aria-label':label});
      const bumped = coloursFor(groups.map((p) => p.key || p.name));
      groups.forEach((p,i)=>{
        const ink=chartColour(colour ? colour(p,i) : bumped[i]);
        const shareText=signed?'':percent(sum?p.amount/sum*100:0);
        const desc=[p.name,baht(p.amount)+' บาท',shareText,p.remainder?'':action].filter(Boolean).join(' · ');
        const part=slices[i];
        if(part?.size){
          const control=svg('g',{role:p.remainder?'img':'button',tabindex:0,'aria-label':desc});
          const title=svg('title',{});title.textContent=desc;
          control.append(title,svg('circle',{cx:60,cy:60,r:49,fill:'none',stroke:ink,'stroke-width':13,
            pathLength:100,'stroke-dasharray':part.size+' '+(100-part.size),transform:'rotate('+(-90+part.start*3.6)+' 60 60)'}));
          if(!p.remainder)control.onclick=()=>select(p);
          if(!p.remainder)control.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(p);}};
          ring.append(control);
        }
        list.append(h('li',null,h(p.remainder?'div':'button',{type:p.remainder?null:'button',class:'cc-share-row',style:'--ink:'+ink+';--delay:'+Math.min(i*18,180)+'ms',
          'data-k':'bar-'+label+'-'+p.key,'aria-label':desc,title:desc,onclick:p.remainder?null:()=>select(p)},
          h('span',{class:'cc-position'},i+1),h('strong',{class:'cc-group-name'},p.name),h('b',null,signed?baht(p.amount)+' บาท':words(p.amount)),
          signed?null:h('span',{class:'cc-share-track'},h('i',{style:{width:Math.abs(p.amount)/peak*100+'%'}})),h('small',null,shareText))));
      });
      return h('div',{class:'cc-breakdown'},signed?note(signedAmountsNote):null,slices.length?h('div',{class:'cc-ring'},reliefRing(ring),
        h('span',null,h('small',null,'รวมที่แสดง'),h('b',null,shortBaht(sum/100)),h('small',null,'บาท'))):null,list);
    }
    const chart1=panel('parts','chart','ค่าใช้จ่ายแยกตาม'+partWord,say1,
      breakdown('สัดส่วนตาม'+partWord,focusCat?costChartRows(parts):parts,pick,drillWord,null,signedParts),
      note((focusCat && parts.length>8?'แสดง 8 อันดับแรก และรวมรายการที่เหลือไว้ในแถวอื่น ๆ':'เลือก'+partWord+'เพื่อ'+drillWord)+(signedParts?'':' · เปอร์เซ็นต์ปัดเศษ')));

    const say2 = stat.peakIndex < 0 ? `ไม่มียอดรายเดือน${what ? 'ของ' + what : ''}ในปี ${state.year}`
      : stat.filled === 1 ? `มีข้อมูลเดือนเดียว: ${months[stat.peakIndex]} ${words(stat.peak)}`
        : `${months[stat.peakIndex]} จ่ายสูงสุด ${words(stat.peak)} · เฉลี่ยเดือนละ ${words(stat.average)}`;
    const series=monthsOf.map((v,i)=>{
      const change=previousMonthChange(monthsOf,i);
      return {label:months[i],net:v===null?null:v/100,peak:i===stat.peakIndex,
        description:months[i]+' · '+(v===null?'ไม่มีรายการ':baht(v)+' บาท')+' · '+
          (change===null?'ไม่มีฐานเทียบเดือนก่อน':(change>0?'+':'')+percent(change)+' จากเดือนก่อน')};
    });
    const chart2=panel('monthly','calendar','ค่าใช้จ่ายรายเดือน',say2,
      ...chartColumns(series,series[stat.peakIndex]||series[0]),note('ยอดบริจาคบันทึกเป็นรายปี · เดือนที่ว่างคือยังไม่มีรายการ'));
    const companies=companySpend(rows,visibleGifts);
    const companyChart=panel('companies','users','ค่าใช้จ่ายแยกตามบริษัท',
      companies.length?companies[0].name+' จ่ายสูงสุด '+words(companies[0].amount):'ยังไม่มีข้อมูลบริษัท',
      breakdown('สัดส่วนตามบริษัท',companies,p=>go({company:p.key}),'กรองบริษัท',p=>companyColours({code:p.key}).colour),note('เปอร์เซ็นต์ที่แสดงเป็นค่าปัดเศษ'));

    // --- the five biggest lines
    const biggest = groupCosts(rows, (r) => r.item).slice(0, 5);
    const firstCat = (item) => rows.find((r) => r.item === item)?.category_code;
    const list = h('section', { class: 'card cc-top' },
      h('div', { class: 'cc-card-head' }, h('h3', null, 'รายการที่จ่ายมากที่สุด 5 อันดับ'),
        link({ view: 'entries' }, { class: 'exec-link' }, 'ดูรายการทั้งหมด', icon('arrow'))),
      biggest.length
        ? h('ol', { class: 'cc-rank' }, biggest.map(([name, amount], i) => h('li', null,
          h('span', { class: 'cc-rank-no' }, String(i + 1)),
          categoryTile(firstCat(name), 'sm'),
          link({ view: 'entries', item: name }, { class: 'cc-rank-name' }, name),
          h('span', { class: 'cc-rank-cat' }, categoryName(firstCat(name))),
          h('b', { class: 'cc-num' }, baht(amount) + ' บาท'))))
        : note('ยังไม่มีรายการรายเดือนในส่วนที่เลือก'));

    cardPeek(list,()=>({title:'รายการที่จ่ายมากที่สุด 5 อันดับ',value:biggest.length ? biggest[0][0]+' '+words(biggest[0][1]) : 'ยังไม่มีรายการ',
      detail:'ปี '+state.year, rows:biggest.map(([name,amount])=>[name,words(amount)]),href:list.querySelector('.exec-link').getAttribute('href')}));
    return [focusLine(), answers, h('div', { class: 'cc-charts' }, chart2, chart1,companyChart,list),
      h('div', { class: 'cc-links' },
        link({ view: 'detail' }, { class: 'btn' }, icon('folder', 'sm'), 'ดูตารางแยกตามหมวดและบริษัท'),
        focusCat || focusGroup ? null : link({ view: 'donations', group: '', category: '', item: '' }, { class: 'btn' }, costIcon('heart', 'sm'), 'ดูยอดบริจาค'))];
  }
  /** "กำลังดู: กลุ่ม › หมวด" with the way back, when the overview is narrowed. */
  function focusLine() {
    if (!state.group && !state.category) return null;
    const g = state.group ? groupOf(state.group) : catOf(state.category) ? groupOf(catOf(state.category).group_code) : null;
    const c = state.category ? catOf(state.category) : null;
    return h('div', { class: 'cc-focus' },
      h('span', { class: 'cc-focus-word' }, 'กำลังดูเฉพาะ'),
      g ? (c ? link({ category: '', item: '' }, { class: 'cc-crumb', 'data-k': 'crumb-group' }, groupLabel(g.code)) : h('span', { class: 'cc-crumb on' }, groupLabel(g.code))) : null,
      c ? [icon('chevron', 'sm'), h('span', { class: 'cc-crumb on' }, categoryLabel(c.code))] : null,
      link({ group: '', category: '', item: '' }, { class: 'btn small', 'data-k': 'focus-clear' }, icon('close', 'sm'), 'ดูทุกกลุ่ม'));
  }

  /* ------------------------------------------------------------ แยกตามหมวด */
  function detail(s) {
    const { cats, groups } = cache;
    const relevant = cats.filter((c) => !state.group || c.group_code === state.group);
    const picked = s.current.filter((r) => (!state.group || relevant.some((c) => c.code === r.category_code))
      && (!state.category || r.category_code === state.category));
    const items = unique(picked.map((r) => r.item));
    const rows = picked.filter((r) => !state.item || r.item === state.item);
    const totals = categoryTotals(rows), whole = totalCost(rows);
    const positive = [...totals.values()].reduce((n, t) => n + Math.max(0, t.amount), 0);
    const share = (amount) => (positive > 0 ? Math.max(0, amount) / positive * 100 : 0);

    // table 1: groups and their categories
    const shareCodes = [];
    for (const g of groups.filter((x) => !state.group || x.code === state.group)) {
      const mine = relevant.filter((c) => c.group_code === g.code && c.code !== 'donations' && totals.has(c.code));
      for (const c of mine) shareCodes.push(c.code);
    }
    const shareInk = new Map(coloursFor(shareCodes).map((ink, i) => [shareCodes[i], ink]));
    const byCategory = [];
    for (const g of groups.filter((x) => !state.group || x.code === state.group)) {
      const mine = relevant.filter((c) => c.group_code === g.code && c.code !== 'donations' && totals.has(c.code));
      if (!mine.length) continue;
      const sum = mine.reduce((n, c) => n + totals.get(c.code).amount, 0);
      byCategory.push({ head: h('span', { class: 'cc-group-head' }, groupLabel(g.code), h('b', { class: 'cc-num' }, baht(sum) + ' บาท')), cls: 'cc-tone-' + groupTone(g.code) });
      for (const c of mine) {
        const t = totals.get(c.code);
        byCategory.push({ rowHead: true, cells: [
          h('button', { type: 'button', class: 'cc-cat-pick', 'data-k': 'cat-' + c.code, title: 'ดูเฉพาะหมวดนี้', onclick: () => go({ group: c.group_code, category: c.code, item: '' }) }, categoryLabel(c.code)),
          fmt.num(t.count),
          baht(t.amount),
          h('span', { class: 'cc-share' }, h('i', { style: '--cc-hue:' + (shareInk.get(c.code) || '#64748b'), 'aria-hidden': 'true' }, h('b', { style: `width:${share(t.amount).toFixed(2)}%` })), percent(share(t.amount))),
        ] });
      }
    }

    // table 2: months × companies
    const codes = unique(rows.map((r) => r.company_code));
    const headers = ['เดือน', ...codes, 'รวม (บาท)'];
    const value = (rs) => (rs.length ? totalCost(rs) / 100 : null);
    const matrix = months.map((m, i) => {
      const monthly = rows.filter((r) => r.month === i + 1);
      return [m, ...codes.map((c) => value(monthly.filter((r) => r.company_code === c))), value(monthly)];
    });
    const sums = ['รวม', ...codes.map((c) => totalCost(rows.filter((r) => r.company_code === c)) / 100), whole / 100];
    const money2 = (v) => (v === null ? '' : fmt.money(v));

    const select = (label, pairs, current, change, k) => {
      const el = h('select', { class: 'input', 'data-k': k, onchange: (e) => change(e.target.value) }, pairs.map(([v, t]) => h('option', { value: v }, t)));
      el.value = current;
      return h('label', { class: 'cc-filter' }, h('span', null, label), el);
    };
    const scopeWords = [state.group ? 'กลุ่ม ' + groupName(state.group) : 'ทุกกลุ่ม', state.category ? 'หมวด ' + categoryName(state.category) : null, state.item ? 'รายการ “' + state.item + '”' : null].filter(Boolean).join(' · ');
    const gifts = s.donated.reduce((n, r) => n + donationUsed(r), 0);

    return [
      h('div', { class: 'cc-filters' },
        select('กลุ่ม', [['', 'ทุกกลุ่ม'], ...groups.map((g) => [g.code, g.name])], state.group, (v) => go({ group: v, category: '', item: '' }), 'f-group'),
        select('หมวด', [['', 'ทุกหมวด'], ...relevant.filter((c) => c.code !== 'donations').map((c) => [c.code, c.name])], state.category, (v) => go({ category: v, item: '' }), 'f-cat'),
        select('รายการ', [['', 'ทุกรายการ'], ...items.map((x) => [x, x])], state.item, (v) => go({ item: v }), 'f-item'),
        state.group || state.category || state.item ? button('ล้างตัวกรอง', () => go({ group: '', category: '', item: '' }), { ico: 'close', k: 'f-clear' }) : null),
      h('p', { class: 'cc-view' }, h('b', null, 'กำลังดู: '), `ปี ${state.year} · ${state.company || 'ทุกบริษัท'} · ${scopeWords} — `,
        h('b', null, `${fmt.num(rows.length)} รายการ รวม ${baht(whole)} บาท`)),
      h('section', { class: 'card pad-0 cc-card' },
        h('div', { class: 'cc-card-head' }, h('h3', null, 'ยอดตามกลุ่มและหมวด'), h('span', { class: 'cc-card-note' }, 'กดชื่อหมวดเพื่อดูเฉพาะหมวดนั้น')),
        byCategory.length
          ? tableOf([{ label: 'หมวด' }, { label: 'จำนวนรายการ', num: true }, { label: 'ยอด (บาท)', num: true }, { label: 'สัดส่วน', cls: 'cc-share-col' }], byCategory,
            { foot: ['รวมทั้งหมด', fmt.num(rows.length), baht(whole), ''], cls: 'cc-cats', label: 'ยอดตามกลุ่มและหมวด' })
          : empty('ไม่พบข้อมูลตามตัวกรอง', 'ลองเลือกกลุ่ม หมวด หรือปีอื่น'),
        gifts && !state.category && !state.item && (!state.group || catOf('donations')?.group_code === state.group)
          ? h('p', { class: 'cc-card-foot' }, categoryTile('donations', 'sm'), `ยอดบริจาครายปี ${baht(gifts)} บาท ไม่อยู่ในตารางนี้ (ไม่มีเดือน) · `, link({ view: 'donations', group: '', category: '', item: '' }, null, 'เปิดแท็บบริจาค'))
          : null),
      h('section', { class: 'card pad-0 cc-card' },
        h('div', { class: 'cc-card-head' }, h('h3', null, 'ยอดรายเดือนแยกบริษัท (บาท)'),
          h('div', { class: 'cc-actions' },
            button('ส่งออก CSV', () => download('ค่าใช้จ่าย-' + state.year, headers, [...matrix, sums]), { small: true, ico: 'download' }),
            button('พิมพ์', () => window.print(), { small: true, ico: 'print' }))),
        rows.length
          ? tableOf(headers.map((label, i) => ({ label, num: i > 0, cls: i === headers.length - 1 ? 'cc-total-col' : '' })),
            matrix.map((r) => ({ rowHead: true, cls: r.at(-1) === null ? 'cc-blank-row' : '', cells: r.map((v, i) => (i ? money2(v) : v)) })),
            { foot: sums.map((v, i) => (i ? fmt.money(v) : v)), cls: 'cc-matrix', label: 'ยอดรายเดือนแยกบริษัท เลื่อนแนวนอนได้' })
          : empty('ไม่พบข้อมูลตามตัวกรอง'),
        rows.length ? h('p', { class: 'cc-card-foot' }, 'ช่องว่าง = เดือนนั้นไม่มีรายการ') : null),
      h('div', { class: 'cc-links' }, link({ view: 'entries' }, { class: 'btn' }, icon('edit', 'sm'), 'เปิดรายการที่ใช้คำนวณ')),
    ];
  }

  /* ------------------------------------------------------------ รายการและแก้ไข */
  function ledger(s) {
    const { cats, groups } = cache;
    const relevant = cats.filter((c) => c.code !== 'donations' && (!state.group || c.group_code === state.group));
    const scoped = s.current
      .filter((r) => relevant.some((c) => c.code === r.category_code) && (!state.category || r.category_code === state.category) && (!state.item || r.item === state.item))
      .sort((a, b) => b.month - a.month || a.company_code.localeCompare(b.company_code) || a.item.localeCompare(b.item, 'th') || a.id.localeCompare(b.id));
    const headers = ['เดือน', 'บริษัท', 'หมวด', 'รายการ', 'ผู้ขาย / บริการ', 'ยอด (บาท)', 'หมายเหตุ'];
    const values = (r) => [months[r.month - 1], r.company_code, categoryName(r.category_code), r.item, r.supplier, r.amount, r.note];
    const found = () => {
      const q = state.search.trim().toLowerCase();
      return q ? scoped.filter((r) => [r.item, r.supplier, r.note, r.company_code, categoryName(r.category_code)].some((v) => String(v ?? '').toLowerCase().includes(q))) : scoped;
    };
    const host = h('div', { class: 'cc-ledger-host' });
    const count = h('b', { class: 'cc-count', 'aria-live': 'polite' });

    function list() {
      const rows = found();
      const last = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1);
      state.page = Math.min(state.page, last);
      count.textContent = `${fmt.num(rows.length)} รายการ · รวม ${baht(totalCost(rows))} บาท`;
      preparePrint = () => {
        const all = box.querySelector('.cc-print-all');
        if (all) all.replaceChildren(tableOf(headers.map((label, i) => ({ label, num: i === 5 })), rows.map((r) => ({ cells: values(r).map((v, i) => (i === 5 ? fmt.money(v) : v)) }))));
      };
      if (!rows.length) {
        host.replaceChildren(h('section', { class: 'card' }, empty(state.search ? `ไม่พบรายการที่มีคำว่า “${state.search}”` : 'ไม่พบรายการตามตัวกรอง',
          state.search ? 'ลองคำอื่น หรือล้างช่องค้นหา' : 'ลองเลือกหมวด ปี หรือบริษัทอื่น',
          write && !state.search ? button('เพิ่มยอดรายเดือน', () => editEntry(), { primary: true, ico: 'plus' }) : null)), h('div', { class: 'cc-print-all' }));
        return;
      }
      const shown = rows.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
      const body = [];
      let month = 0;
      for (const r of shown) {
        if (r.month !== month) {
          month = r.month;
          const of = rows.filter((x) => x.month === month);
          body.push({ head: h('span', { class: 'cc-group-head' }, h('span', { class: 'cc-month' }, icon('calendar', 'sm'), `${months[month - 1]} ${state.year}`),
            h('span', { class: 'cc-month-sum' }, `${fmt.num(of.length)} รายการ · `, h('b', { class: 'cc-num' }, baht(totalCost(of)) + ' บาท'))) });
        }
        body.push({ cls: 'cc-entry' + (cents(r.amount) < 0 ? ' neg' : ''), cells: [
          h('span', { class: 'cc-company' }, r.company_code),
          categoryLabel(r.category_code),
          h('span', { class: 'cc-item' }, h('b', null, r.item), r.supplier ? h('small', null, r.supplier) : null),
          fmt.money(r.amount),
          r.note || '',
          ...(write ? [h('span', { class: 'cc-row-acts' },
            button('แก้ไข', () => editEntry(r), { small: true, ico: 'edit' }),
            button('ลบ', () => remove('erp_cost_entries', r, `${r.item} · ${months[r.month - 1]} ${r.year_be} · ${r.company_code}`), { small: true, ghost: true, ico: 'trash', title: 'ลบรายการนี้' }))] : []),
        ] });
      }
      host.replaceChildren(
        h('section', { class: 'card pad-0 cc-card cc-screen-only' },
          tableOf([{ label: 'บริษัท' }, { label: 'หมวด' }, { label: 'รายการ' }, { label: 'ยอด (บาท)', num: true }, { label: 'หมายเหตุ', cls: 'cc-note-col' }, ...(write ? [{ label: '', cls: 'cc-acts-col' }] : [])],
            body, { stack: true, cls: 'cc-ledger' }),
          last > 0 ? h('div', { class: 'cc-pager' },
            button('ก่อนหน้า', () => { state.page--; list(); host.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }); }, { small: true, ico: 'back', k: 'pg-prev' }),
            h('span', null, `หน้า ${state.page + 1} จาก ${last + 1}`),
            button('ถัดไป', () => { state.page++; list(); host.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }); }, { small: true, ico: 'arrow', k: 'pg-next' })) : null),
        h('div', { class: 'cc-print-all' }));
      host.querySelector('[data-k="pg-prev"]')?.toggleAttribute('disabled', state.page === 0);
      host.querySelector('[data-k="pg-next"]')?.toggleAttribute('disabled', state.page >= last);
    }

    const pick = h('select', { class: 'input', 'data-k': 'l-cat', onchange: (e) => go({ category: e.target.value, item: '' }) },
      h('option', { value: '' }, 'ทุกหมวด'),
      groups.filter((g) => relevant.some((c) => c.group_code === g.code)).map((g) => h('optgroup', { label: g.name },
        relevant.filter((c) => c.group_code === g.code).map((c) => h('option', { value: c.code }, c.name)))));
    pick.value = state.category;
    const search = h('input', { class: 'input', type: 'search', placeholder: 'ค้นหารายการ ผู้ขาย หรือหมายเหตุ…', 'aria-label': 'ค้นหารายการ', value: state.search,
      oninput: (e) => { state.search = e.target.value; state.page = 0; list(); } });
    list();
    return [
      h('div', { class: 'cc-filters' },
        h('label', { class: 'cc-filter' }, h('span', null, 'หมวด'), pick),
        h('label', { class: 'cc-filter grow' }, h('span', null, 'ค้นหา'), search),
        h('div', { class: 'cc-actions' },
          write ? button('เพิ่มยอดรายเดือน', () => editEntry(), { primary: true, ico: 'plus' }) : null,
          button('ส่งออก CSV', () => download('รายการค่าใช้จ่าย-' + state.year, headers, found().map(values)), { ico: 'download' }),
          button('พิมพ์', () => window.print(), { ico: 'print' }))),
      h('p', { class: 'cc-view' }, h('b', null, 'กำลังดู: '), `ปี ${state.year} · ${state.company || 'ทุกบริษัท'}`
        + (state.group ? ` · กลุ่ม ${groupName(state.group)}` : '') + (state.category ? ` · หมวด ${categoryName(state.category)}` : '') + ' — ', count,
      state.item ? h('span', { class: 'cc-chip' }, `เฉพาะ “${state.item}”`, h('button', { type: 'button', 'aria-label': 'เลิกกรองตามรายการนี้', 'data-k': 'item-clear', onclick: () => go({ item: '' }) }, icon('close', 'sm'))) : null),
      host,
      write ? trash('erp_cost_entries', 'id,category_code,year_be,month,company_code,item,amount,deleted_at,updated_at',
        (r) => `${months[r.month - 1]} · ${r.company_code} · ${categoryName(r.category_code)} · ${r.item} · ${fmt.money(r.amount)} บาท`) : null,
    ];
  }

  /* ------------------------------------------------------------ บริจาค */
  function donationPage(s) {
    if (!cache.cats.some((c) => c.code === 'donations')) return [h('section', { class: 'card' }, empty('บัญชีนี้ไม่มีสิทธิ์อ่านยอดบริจาค'))];
    s = { ...s, donated: [...s.donated].sort((a, b) => a.company_code.localeCompare(b.company_code)) };
    const t = donationTotals(s.donated);
    const headers = ['บริษัท', 'ประมาณการ', 'ทั่วไป', 'การศึกษาและกีฬา', 'บริจาครวม', 'เหลือตามประมาณการ', 'เหลือตามเอกสาร'];
    const values = s.donated.map((r) => [r.company_code, r.estimate, r.general, r.education, donationUsed(r) / 100,
      blank(r.estimate) ? null : (cents(r.estimate) - donationUsed(r)) / 100, r.reported_remaining]);
    const cell = (v) => (blank(v) ? '' : fmt.money(v));
    const used = (r) => {
      if (blank(r.estimate) || cents(r.estimate) <= 0) return h('span', { class: 'cc-dim' }, 'ไม่ได้ตั้งประมาณการ');
      const p = donationUsed(r) / cents(r.estimate) * 100;
      return h('span', { class: 'cc-share' + (p > 100 ? ' over' : '') }, h('i', { class: 'cc-tone-pink', 'aria-hidden': 'true' }, h('b', { style: `width:${Math.min(100, p).toFixed(2)}%` })), percent(p));
    };
    const [uN, uUnit] = split(words(t.used));
    const actions = h('div', { class: 'cc-actions' },
      write ? button('เพิ่มยอดบริจาค', () => editDonation(), { primary: true, ico: 'plus' }) : null,
      button('ส่งออก CSV', () => download('บริจาค-' + state.year, headers, values), { ico: 'download' }),
      button('พิมพ์', () => window.print(), { ico: 'print' }));
    return [
      peekKpis(h('div', { class: 'kpi-grid cc-answers' },
        h('div', { class: 'kpi cc-answer-main' },
          h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico cc-tone-pink' }, costIcon('heart')), `ปี ${state.year} บริจาคไปแล้ว`),
          h('div', { class: 'kpi-value' }, uN, h('small', null, uUnit)),
          h('div', { class: 'kpi-hint' }, `${baht(t.used)} บาท · ทั่วไป ${words(t.general)} + การศึกษาและกีฬา ${words(t.education)}`)),
        h('div', { class: 'kpi' },
          h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon('flag')), 'ประมาณการทั้งปี'),
          t.estimate === null ? h('div', { class: 'kpi-value cc-answer-text' }, 'ไม่ได้ตั้งไว้') : h('div', { class: 'kpi-value' }, split(words(t.estimate))[0], h('small', null, split(words(t.estimate))[1])),
          h('div', { class: 'kpi-hint' }, `${fmt.num(t.rows)} บริษัทที่มีข้อมูล` + (state.company ? '' : ' · รวมทุกบริษัท'))),
        h('div', { class: 'kpi' + (t.left !== null && t.left < 0 ? ' danger' : '') },
          h('div', { class: 'kpi-label' }, h('span', { class: 'kpi-ico' }, icon(t.left !== null && t.left < 0 ? 'alert' : 'check')), t.left !== null && t.left < 0 ? 'เกินประมาณการ' : 'ยังเหลือตามประมาณการ'),
          t.left === null ? h('div', { class: 'kpi-value cc-answer-text' }, 'คิดไม่ได้') : h('div', { class: 'kpi-value' }, split(words(Math.abs(t.left)))[0], h('small', null, split(words(Math.abs(t.left)))[1])),
          h('div', { class: 'kpi-hint' }, t.left === null ? 'ยังไม่มีประมาณการ' : 'ประมาณการ − บริจาคทั่วไป − การศึกษาและกีฬา'))),index=>({
        detail:'ปี '+state.year+' · '+(state.company || 'ทุกบริษัท'),
        rows:values.map(v=>[v[0],cell(v[[4,1,5][index]]) || 'ไม่มีประมาณการ'])
      })),
      h('section', { class: 'card pad-0 cc-card' },
        h('div', { class: 'cc-card-head' }, h('h3', null, categoryLabel('donations'), ` ประจำปี ${state.year} แยกบริษัท`), actions),
        s.donated.length
          ? tableOf([{ label: 'บริษัท' }, { label: 'ประมาณการ', num: true }, { label: 'ทั่วไป', num: true }, { label: 'การศึกษาและกีฬา', num: true }, { label: 'บริจาครวม', num: true, cls: 'cc-total-col' },
            { label: 'ใช้ไปของประมาณการ', cls: 'cc-share-col' }, { label: 'เหลือตามประมาณการ', num: true }, { label: 'เหลือตามเอกสาร', num: true }, ...(write ? [{ label: '', cls: 'cc-acts-col' }] : [])],
          s.donated.map((r, i) => ({ rowHead: true, cells: [
            h('span', { class: 'cc-company' }, r.company_code), cell(values[i][1]), cell(values[i][2]), cell(values[i][3]), cell(values[i][4]), used(r), cell(values[i][5]), cell(values[i][6]),
            ...(write ? [h('span', { class: 'cc-row-acts' }, button('แก้ไข', () => editDonation(r), { small: true, ico: 'edit' }),
              button('ลบ', () => remove('erp_cost_donations', r, `ยอดบริจาค ${r.company_code} ปี ${r.year_be}`), { small: true, ghost: true, ico: 'trash', title: 'ลบยอดบริจาคนี้' }))] : []),
          ] })),
          { stack: true, cls: 'cc-gifts', foot: s.donated.length > 1 ? ['รวม', t.estimate === null ? '' : baht(t.estimate), baht(t.general), baht(t.education), baht(t.used), '', t.left === null ? '' : baht(t.left), t.reportedRemaining === null ? '' : baht(t.reportedRemaining), ...(write ? [''] : [])] : null })
          : empty(`ยังไม่มียอดบริจาคของปี ${state.year}` + (state.company ? ` (${state.company})` : ''), '', write ? button('เพิ่มยอดบริจาค', () => editDonation(), { primary: true, ico: 'plus' }) : null),
        h('div', { class: 'cc-card-foot cc-explain' },
          h('p', null, icon('info', 'sm'), 'ตามหมายเหตุในทะเบียนเดิม การบริจาคทั่วไปหักได้ไม่เกิน 2% ของกำไรสุทธิ'),
          h('p', null, icon('info', 'sm'), 'คงเหลือตามประมาณการ = ประมาณการ − บริจาคทั่วไป − การศึกษาและกีฬา เทียบกับคงเหลือที่บันทึกในเอกสาร · ช่องว่าง = ไม่ได้บันทึก'))),
      cache.reference?.length
        ? h('details', { class: 'card cc-reference' },
          h('summary', null, 'ตารางประกอบจากต้นฉบับ · ทุกปีและบริษัท'),
          note('เก็บลำดับและข้อความเดิม แยกจากยอดบริจาคข้างต้น'),
          tableOf([{ label: 'แถว' }, ...Array.from({ length: 7 }, (_, i) => ({ label: String.fromCharCode(77 + i) }))], cache.reference.map((r) => ({ cells: [r.source_row, ...r.cells] }))))
        : null,
      write ? trash('erp_cost_donations', 'id,year_be,company_code,general,education,deleted_at,updated_at',
        (r) => `${r.company_code} · บริจาครวม ${fmt.money(donationUsed(r) / 100)} บาท`) : null,
    ];
  }

  /* ------------------------------------------------------------ ตั้งค่าหมวดและสิทธิ์ */
  function settings() {
    const { groups, cats, access, users } = cache;
    const editType = (category, row = null, preset = {}) => form((row ? 'แก้ไข' : 'เพิ่ม') + (category ? 'หมวด' : 'กลุ่ม'),
      category ? 'erp_cost_categories' : 'erp_cost_groups', row, [
        ...(category ? [{ key: 'group_code', label: 'กลุ่ม', type: 'select', required: true, options: groups.map((g) => ({ value: g.code, label: g.name })) }] : []),
        { key: 'name', label: 'ชื่อ', required: true },
        { key: 'sort_order', label: 'ลำดับ', type: 'number', step: 1, required: true, help: 'เลขน้อยอยู่ก่อน' },
        { key: 'hidden', label: 'ซ่อนจากตัวเลือกเพิ่มรายการ', type: 'checkbox' },
        ...(category ? [{ key: 'restricted', label: 'จำกัดสิทธิ์เฉพาะผู้ได้รับอนุญาต', type: 'checkbox', disabled: row?.code === 'salary' }] : []),
      ], { sort_order: 100, ...preset }, { code: crypto.randomUUID() }, 'code');

    async function setAccess(userId, categoryCode, allowed) {
      const old = access.find((a) => a.user_id === userId && a.category_code === categoryCode);
      if (old) {
        const saved = await run(sb.from('erp_cost_access').update({ allowed }).eq('user_id', userId).eq('category_code', categoryCode).eq('updated_at', old.updated_at).select('user_id'));
        if (!saved.length) throw Error('สิทธิ์ถูกแก้ไขแล้ว กรุณาเปิดข้อมูลล่าสุด');
      } else if (allowed) {
        await run(sb.from('erp_cost_access').insert({ user_id: userId, category_code: categoryCode, allowed }));
      }
    }
    async function refreshAccess() { cache.access = null; cache.users = null; await extras(); draw(); }
    async function editAccess() {
      const result = await openForm({
        title: 'สิทธิ์อ่านหมวดจำกัด',
        fields: [
          { key: 'user_id', label: 'บัญชีผู้ใช้', type: 'select', required: true, options: users.filter((u) => u.role !== 'admin').map((u) => ({ value: u.id, label: u.name + ' · ' + u.role })) },
          { key: 'category_code', label: 'หมวด', type: 'select', required: true, options: cats.filter((c) => c.restricted).map((c) => ({ value: c.code, label: c.name })) },
          { key: 'action', label: 'สิทธิ์', type: 'select', required: true, options: [{ value: 'grant', label: 'อนุญาตให้อ่าน' }, { value: 'revoke', label: 'ถอนสิทธิ์' }] },
        ],
        values: { action: 'grant' },
        onSubmit: (v) => setAccess(v.user_id, v.category_code, v.action === 'grant'),
      });
      if (result) { toast('บันทึกแล้ว'); await refreshAccess(); }
    }
    function visibilityMenu(row, table) {
      if (!admin) return null;
      return statusMenu({ current: row.hidden, currentLabel: row.hidden ? 'ซ่อน' : 'แสดง',
        choices: [{ key: false, label: 'แสดง' }, { key: true, label: 'ซ่อน' }],
        onPick: async hidden => {
          await store(table, row, { hidden }, 'code');
          await reload();
          flashStatus(table + row.code, box);
        } });
    }
    const granted = access.filter((a) => a.allowed);
    const status = (row) => [row.hidden ? h('span', { class: 'badge gray' }, 'ซ่อน') : null,
      row.restricted ? h('span', { class: 'badge amber' }, icon('lock', 'sm'), 'จำกัดสิทธิ์') : null];
    return [
      h('section', { class: 'card pad-0 cc-card' },
        h('div', { class: 'cc-card-head' }, h('h3', null, 'กลุ่มและหมวดค่าใช้จ่าย'),
          h('div', { class: 'cc-actions' }, button('เพิ่มกลุ่ม', () => editType(false), { small: true, ico: 'plus' }), button('เพิ่มหมวด', () => editType(true), { small: true, ico: 'plus', primary: true }))),
        h('p', { class: 'cc-card-note pad' }, 'เรียงตาม “ลำดับ” (เลขน้อยอยู่ก่อน) · กลุ่มหรือหมวดที่ซ่อนจะไม่ให้เลือกตอนเพิ่มรายการ แต่ยอดเดิมยังนับ · รูปและสีกำหนดตามหมวดเริ่มต้น หมวดที่เพิ่มใหม่ใช้รูปป้ายกลาง'),
        h('div', { class: 'cc-tree' }, groups.map((g) => h('section', { class: 'cc-tree-group cc-tone-' + groupTone(g.code) + (g.hidden ? ' off' : '') },
          h('header', null, groupTile(g.code), h('b', null, g.name), h('span', { class: 'cc-order' }, 'ลำดับ ' + g.sort_order), status(g),
            h('span', { class: 'cc-row-acts', 'data-status-row':'erp_cost_groups'+g.code }, visibilityMenu(g, 'erp_cost_groups'), button('เพิ่มหมวดในกลุ่มนี้', () => editType(true, null, { group_code: g.code }), { small: true, ghost: true, ico: 'plus' }), button('แก้ไขกลุ่ม', () => editType(false, g), { small: true, ico: 'edit' }))),
          h('ul', null, cats.filter((c) => c.group_code === g.code).map((c) => h('li', { class: c.hidden ? 'off' : null },
            categoryTile(c.code, 'sm'), h('span', { class: 'cc-tree-name' }, c.name), h('span', { class: 'cc-order' }, 'ลำดับ ' + c.sort_order), status(c),
            h('span', { class: 'cc-row-acts', 'data-status-row':'erp_cost_categories'+c.code }, visibilityMenu(c, 'erp_cost_categories'), button('แก้ไข', () => editType(true, c), { small: true, ico: 'edit' })))),
          cats.some((c) => c.group_code === g.code) ? null : h('li', { class: 'cc-dim' }, 'ยังไม่มีหมวดในกลุ่มนี้')))),
        cats.some((c) => !groups.some((g) => g.code === c.group_code)) ? note('มีหมวดที่ไม่อยู่ในกลุ่มใด กรุณาแก้ไขกลุ่มของหมวดนั้น', 'pad') : null)),
      h('section', { class: 'card pad-0 cc-card' },
        h('div', { class: 'cc-card-head' }, h('h3', null, 'บัญชีที่ได้รับสิทธิ์อ่านหมวดจำกัด'),
          h('div', { class: 'cc-actions' }, button('ให้หรือถอนสิทธิ์', editAccess, { small: true, primary: true, ico: 'key' }))),
        h('p', { class: 'cc-card-note pad' }, 'ผู้ดูแลอ่านได้ทุกหมวด บัญชีอื่นต้องได้รับอนุญาตและเปิดเมนูค่าใช้จ่ายบริษัท'),
        granted.length
          ? tableOf([{ label: 'บัญชี' }, { label: 'หมวดที่อ่านได้' }, { label: '', cls: 'cc-acts-col' }], granted.map((a) => {
            const u = users.find((x) => x.id === a.user_id);
            return { rowHead: true, cells: [
              h('span', { class: 'cc-item' }, h('b', null, u?.name || 'บัญชีที่ไม่ใช้งาน'), u ? h('small', null, u.role) : null),
              categoryLabel(a.category_code),
              h('span', { class: 'cc-row-acts' }, button('ถอนสิทธิ์', async () => {
                if (!(await confirmBox(`ถอนสิทธิ์อ่านหมวด “${categoryName(a.category_code)}” ของบัญชี ${u?.name || ''}?`, { danger: true, okText: 'ถอนสิทธิ์' }))) return;
                await setAccess(a.user_id, a.category_code, false);
                toast('ถอนสิทธิ์แล้ว');
                await refreshAccess();
              }, { small: true, ghost: true, ico: 'close' })),
            ] };
          }), { stack: true })
          : empty('ยังไม่มีบัญชีอื่นที่ได้รับสิทธิ์', 'ตอนนี้มีเฉพาะผู้ดูแลระบบที่เห็นหมวดจำกัด เช่น เงินเดือนและผลตอบแทน')),
    ];
  }

  /* ------------------------------------------------------------ the page */
  function draw() {
    if (!alive || !cache) return;
    const { cats, entries, donations } = cache;
    const all = [...entries, ...donations];
    if (!state.year) {
      const have = all.map((r) => r.year_be);
      state.year = have.includes(currentYear) || !have.length ? currentYear : have.reduce((a, b) => Math.max(a, b), 0);
    }
    const focused = box.contains(document.activeElement) ? document.activeElement.dataset?.k : null;
    const s = costSummary(entries, donations, cats, cache.groups, state.year, state.company);
    const years = unique([state.year, currentYear, ...all.map((r) => r.year_be)]).reverse();
    const firms = unique([...all.map((r) => r.company_code), ...(state.company ? [state.company] : [])]);
    const noSalary = !cats.some((c) => c.code === 'salary');
    preparePrint = () => {};

    const seg = (label, pairs, value, change, name) => {
      const id = 'cc-' + name;
      return h('div', { class: 'cc-scope-group' }, h('span', { class: 'cc-scope-label', id }, label),
        pairs.length <= 9
          ? h('div', { class: 'seg cc-seg', role: 'group', 'aria-labelledby': id }, pairs.map(([v, text]) => h('button', {
            type: 'button', 'aria-pressed': String(v === value), 'data-k': name + '-' + v, onclick: () => change(v) }, text)))
          : (() => { const el = h('select', { class: 'input', 'aria-labelledby': id, 'data-k': name, onchange: (e) => change(e.target.value) }, pairs.map(([v, text]) => h('option', { value: v }, text))); el.value = value; return el; })());
    };

    box.replaceChildren();
    pageHeader(box, {
      title: 'ค่าใช้จ่ายบริษัท',
      subtitle: 'ค่าใช้จ่ายประจำของบริษัทรายเดือน ใช้ดูต้นทุนรวม · เอกสารจ่ายเงินแต่ละใบอยู่ที่เมนู “ค่าใช้จ่าย”',
      actions: [
        write && state.view !== 'settings' && state.view !== 'donations' ? { label: 'เพิ่มยอดรายเดือน', icon: 'plus', primary: true, onClick: () => editEntry().catch((e) => toast(dbError(e), 'error')) } : null,
      ],
    });
    box.append(h('nav', { class: 'tabs cc-tabs', 'aria-label': 'มุมมองค่าใช้จ่าย' }, tabs.map(([id, label, ico]) =>
      link({ view: id, group: '', category: '', item: '', search: '' }, { class: 'tab' + (id === state.view ? ' active' : ''), 'aria-current': id === state.view ? 'page' : null, 'data-k': 'tab-' + id },
        costIcon(ico, 'sm'), label))));
    const refresh = h('div', { class: 'cc-fresh' }, h('span', null, 'ข้อมูล ณ ' + cache.at.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.'),
      button('รีเฟรช', async () => { await reload(); toast('โหลดข้อมูลล่าสุดแล้ว'); }, { small: true, ico: 'refresh', k: 'refresh', title: 'อ่านข้อมูลจากทะเบียนอีกครั้ง' }));
    if (state.view !== 'settings') {
      box.append(
        h('div', { class: 'cc-scope' },
          seg('ปี พ.ศ.', years.map((y) => [y, String(y)]), state.year, (v) => go({ year: Number(v) }), 'year'),
          seg('บริษัท', [['', 'ทุกบริษัท'], ...firms.map((c) => [c, c])], state.company, (v) => go({ company: v }), 'company'),
          refresh),
        noSalary
          ? h('p', { class: 'cc-notice', role: 'note' }, icon('lock'), h('span', null, h('b', null, 'ยอดรวมไม่รวมเงินเดือนและผลตอบแทน'), ' · บัญชีนี้ไม่มีสิทธิ์ดูหมวดนั้น หน้านี้แสดงเฉพาะหมวดที่บัญชีนี้อ่านได้'))
          : admin ? '' : h('p', { class: 'cc-quiet' }, 'แสดงเฉพาะหมวดที่บัญชีนี้อ่านได้'),   // '' and not null: append() would write the word
        h('p', { class: 'cc-print-title' }, `ค่าใช้จ่ายบริษัท · ปี ${state.year} · ${state.company || 'ทุกบริษัท'} · ${tabLabel(state.view)}` + (noSalary ? ' · ยอดรวมไม่รวมเงินเดือนและผลตอบแทน' : '')));
    } else {
      box.append(h('div', { class: 'cc-scope only-fresh' }, refresh));
    }
    if (!cats.length) {
      box.append(h('section', { class: 'card' }, empty('บัญชีนี้ยังไม่มีหมวดค่าใช้จ่ายที่อ่านได้', 'ติดต่อผู้ดูแลระบบเพื่อขอสิทธิ์')));
      return;
    }
    const needs = (state.view === 'donations' && !cache.reference) || (state.view === 'settings' && !cache.access);
    if (needs) {
      // a tab opened without a page load: its own rows are read once, then it is drawn
      const wait = loadingBox(box);
      const seq = revision;
      extras().then(() => { if (alive && seq === revision) draw(); }, (e) => { if (alive) wait.replaceWith(note(dbError(e))); });
      return;
    }
    const content = { overview, detail, entries: ledger, donations: donationPage, settings }[state.view](s);
    box.append(h('div', { class: 'cc-body cc-view-' + state.view }, content));
    // the keyboard stays where it was; after a drill-down (the bar is gone) it goes to the way back
    if (focused) (box.querySelector('[data-k="' + CSS.escape(focused) + '"]') || box.querySelector('[data-k="focus-clear"]'))?.focus({ preventScroll: true });
  }

  const stopPrint = prepareChartPrint(box,'details.cc-chart');
  const beforePrint = () => preparePrint();
  window.addEventListener('beforeprint', beforePrint);
  await first();
  return () => {
    alive = false;
    revision++;
    window.removeEventListener('beforeprint', beforePrint);
    stopPrint();
  };
}
