import { sb, h, user, can, fmt, openForm, pageHeader, toast, dbError, loadingBox } from '../core.js';
import { months } from '../report-values.js';
import { cents, totalCost, donationUsed, costSummary, csvCell } from '../company-cost-data.js';

const base = 'finance/company-costs';
const tabs = {
  overview: 'ภาพรวม',
  detail: 'แยกตามหมวด',
  entries: 'รายการและแก้ไข',
  donations: 'บริจาค',
  settings: 'ตั้งค่าหมวดและสิทธิ์',
};
const style = new URL('./company-costs.css', import.meta.url).href;
const money = (n) => fmt.money(n / 100);
const signed = (n) => (n > 0 ? '+' : '') + money(n);
const muted = (text) => h('p', { class: 'cc-muted' }, text);
const btn = (text, action, primary = false) =>
  h(
    'button',
    {
      type: 'button',
      class: 'btn' + (primary ? ' primary' : ''),
      onclick: async () => {
        try {
          await action();
        } catch (e) {
          toast(dbError(e), 'error');
        }
      },
    },
    text,
  );
const card = (title, ...body) =>
  h('section', { class: 'cc-card' }, h('div', { class: 'cc-card-title' }, h('h3', {}, title)), body);
const options = (rows) => rows.map((r) => ({ value: r.code, label: r.name }));
const fld = (key, label, props = {}) => ({ key, label, ...props });
const textField = (key, label) => fld(key, label, { required: true });
const drop = (key, label, items) => fld(key, label, { type: 'select', required: true, options: items });
const sorted = (rows) =>
  rows.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'th'));
const unique = (xs) => [...new Set(xs)].sort();
async function run(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
async function loadRows(table, columns, key, apply = (q) => q) {
  const rows = [];
  for (let start = 0; ; start += 1000) {
    const page = await run(
      apply(sb.from(table).select(columns))
        .order(key)
        .range(start, start + 999),
    );
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}
function select(label, pairs, value, change) {
  const el = h(
    'select',
    { class: 'input', 'aria-label': label, onchange: (e) => change(e.target.value) },
    pairs.map(([v, t]) => h('option', { value: v }, t)),
  );
  el.value = value;
  return h('label', {}, label, el);
}
function table(headers, rows, numeric = []) {
  const cls = (i) => (numeric.includes(i) ? 'cc-num' : '');
  return rows.length
    ? h(
        'div',
        { class: 'cc-table-wrap', tabindex: 0 },
        h(
          'table',
          { class: 'cc-table' },
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              headers.map((v, i) => h('th', { scope: 'col', class: cls(i) }, v)),
            ),
          ),
          h(
            'tbody',
            {},
            rows.map((cells) =>
              h(
                'tr',
                {},
                cells.map((v, i) => h('td', { class: cls(i) }, v)),
              ),
            ),
          ),
        ),
      )
    : muted('ไม่พบข้อมูลตามตัวกรอง');
}
function download(filename, headers, rows) {
  const data = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', data], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: filename + '.csv' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function store(table, row, values, pk = 'id') {
  const query = row
    ? sb.from(table).update(values).eq(pk, row[pk]).eq('updated_at', row.updated_at)
    : sb.from(table).insert(values);
  const result = await run(query.select(pk));
  if (result.length !== 1) throw Error('ข้อมูลถูกแก้ไขหรือสิทธิ์เปลี่ยน กรุณาเปิดรายการล่าสุด');
}
export async function mountCompanyCosts(root, ctx) {
  if (!document.querySelector('link[href="' + style + '"]'))
    document.head.append(h('link', { rel: 'stylesheet', href: style }));
  root.classList.add('cc-page');
  const admin = user().role === 'admin',
    write = can('write');
  const allowedTabs = Object.keys(tabs).filter((t) => t !== 'settings' || admin);
  let groups = [],
    cats = [],
    entries = [],
    donations = [],
    reference = [],
    access = [],
    users = [];
  const [requested, yearParam, companyParam, groupParam, catParam, itemParam] = ctx.params || [];
  let view = allowedTabs.includes(requested) ? requested : 'overview',
    year = Number(yearParam) || 0;
  let company = companyParam === 'all' ? '' : companyParam || '',
    group = groupParam === 'all' ? '' : groupParam || '',
    category = catParam || '';
  let item = itemParam || '',
    page = 0,
    preparePrint = () => {};
  const currentYear = Number(fmt.today().slice(0, 4)) + 543;
  if (category === 'all') category = '';
  const path = (v, g = '', c = '', selectedItem = '') =>
    '#/' +
    [
      base,
      v,
      year,
      company || 'all',
      g || 'all',
      ...(c || selectedItem ? [c || 'all'] : []),
      ...(selectedItem ? [selectedItem] : []),
    ]
      .map((s, i) => (i ? encodeURIComponent(s) : s))
      .join('/');
  const jump = (v, g = '', c = '', selectedItem = '') => {
    location.hash = path(v, g, c, selectedItem);
  };
  const categoryName = (code) => cats.find((c) => c.code === code)?.name || code;
  const scope = () => costSummary(entries, donations, cats, groups, year, company);
  let revision = 0;
  async function load() {
    const seq = ++revision;
    root.replaceChildren();
    loadingBox(root);
    try {
      const result = await Promise.all([
        loadRows('erp_cost_groups', '*', 'code'),
        loadRows('erp_cost_categories', '*', 'code'),
        loadRows(
          'erp_cost_entries',
          'id,category_code,year_be,month,company_code,item,supplier,amount,note,updated_at',
          'id',
          (q) => q.is('deleted_at', null),
        ),
        loadRows(
          'erp_cost_donations',
          'id,year_be,company_code,estimate,general,education,reported_remaining,note,updated_at',
          'id',
          (q) => q.is('deleted_at', null),
        ),
        view === 'donations'
          ? loadRows('erp_cost_donation_reference', 'source_row,source_key,cells', 'source_row')
          : [],
        view === 'settings' && admin
          ? run(
              sb.from('erp_cost_access').select('user_id,category_code,allowed,updated_at').order('user_id'),
            )
          : [],
        view === 'settings' && admin
          ? loadRows('erp_users', 'id,name,role', 'id', (q) => q.eq('active', true))
          : [],
      ]);
      if (seq !== revision || !root.isConnected) return;
      [groups, cats, entries, donations, reference, access, users] = result;
      sorted(groups);
      sorted(cats);
      const years = [...entries, ...donations].map((r) => r.year_be);
      if (!year)
        year =
          years.includes(currentYear) || !years.length
            ? currentYear
            : years.reduce((a, b) => Math.max(a, b), 0);
      draw();
    } catch (e) {
      if (root.isConnected && seq === revision) root.replaceChildren(muted(dbError(e)), btn('ลองใหม่', load));
    }
  }
  async function form(title, tableName, row, fields, defaults = {}, extra = {}, pk = 'id') {
    const values = Object.fromEntries(fields.map((f) => [f.key, row?.[f.key] ?? defaults[f.key] ?? null]));
    const result = await openForm({
      title,
      fields,
      values,
      wide: true,
      onSubmit: async (vals) => {
        const patch = { ...vals };
        if ('company_code' in patch) patch.company_code = patch.company_code.trim().toUpperCase();
        if (!row) Object.assign(patch, extra);
        await store(tableName, row, patch, pk);
      },
    });
    if (result) {
      toast('บันทึกแล้ว');
      await load();
    }
  }
  const yearField = fld('year_be', 'ปี พ.ศ.', {
    type: 'number',
    required: true,
    min: 2400,
    max: 2799,
    step: 1,
  });
  function edit(row = null) {
    const choices = cats.filter(
      (c) =>
        c.code !== 'donations' &&
        (c.code === row?.category_code ||
          (!c.hidden && !groups.find((g) => g.code === c.group_code)?.hidden)),
    );
    const fields = [
      yearField,
      drop(
        'month',
        'เดือน',
        months.map((m, i) => ({ value: i + 1, label: m })),
      ),
      textField('company_code', 'บริษัท'),
      drop('category_code', 'หมวด', options(choices)),
      textField('item', 'รายการ'),
      fld('supplier', 'ผู้ขาย / บริการ'),
      fld('amount', 'ยอด (บาท)', { type: 'money', required: true }),
      fld('note', 'หมายเหตุ', { type: 'textarea' }),
    ];
    return form(
      row ? 'แก้ไขยอดรายเดือน' : 'เพิ่มยอดรายเดือน',
      'erp_cost_entries',
      row,
      fields,
      {
        year_be: year,
        month: Number(fmt.today().slice(5, 7)),
        company_code: company,
        category_code: category,
      },
      { id: crypto.randomUUID() },
    );
  }
  function donationForm(row = null) {
    return form(
      row ? 'แก้ไขยอดบริจาค' : 'เพิ่มยอดบริจาคประจำปี',
      'erp_cost_donations',
      row,
      [
        yearField,
        textField('company_code', 'บริษัท'),
        ...[
          ['estimate', 'ประมาณการ'],
          ['general', 'บริจาคทั่วไป'],
          ['education', 'การศึกษาและกีฬา'],
          ['reported_remaining', 'คงเหลือตามเอกสาร'],
        ].map(([k, l]) => fld(k, l + ' (บาท)', { type: 'money' })),
        fld('note', 'หมายเหตุ', { type: 'textarea' }),
      ],
      { year_be: year, company_code: company },
      { id: crypto.randomUUID() },
    );
  }
  function overview(s) {
    const amount = (g) => g.current + (g.donated || 0);
    const delta = (g) => amount(g) - g.prior - (g.priorDonated || 0);
    const comparable = s.byGroup
      .filter((g) => (g.priorCount || g.previousDonationCount) && (g.count || g.donationCount))
      .sort((a, b) => delta(b) - delta(a));
    const rise = comparable[0];
    const peak = Math.max(1, ...s.months.map((n) => Math.abs(n ?? 0)));
    return [
      h(
        'section',
        { class: 'cc-hero' },
        'ค่าใช้จ่ายรวมยอดบริจาคที่บันทึก ปี ' + year,
        h('strong', {}, money(s.spent) + ' บาท'),
        muted(
          s.hasPrevious
            ? 'ปี ' +
                (year - 1) +
                ' รวม ' +
                money(s.priorSpent) +
                ' บาท · ส่วนต่าง ' +
                signed(s.spent - s.priorSpent) +
                ' บาท'
            : 'ไม่มีข้อมูลปีก่อนสำหรับเปรียบเทียบ',
        ),
        muted(
          'ค่าใช้จ่ายรายเดือน ' + money(s.total) + ' บาท + บริจาคจริงรายปี ' + money(s.spent - s.total) + ' บาท',
        ),
      ),
      h(
        'div',
        { class: 'cc-grid' },
        s.byGroup
          .filter((g) => !g.hidden || g.count || g.priorCount || g.donationCount)
          .map((g) =>
            h(
              'button',
              {
                type: 'button',
                class: 'cc-metric',
                onclick: () => jump(g.donated !== null && !g.count ? 'donations' : 'detail', g.code),
              },
              g.name,
              h('strong', {}, money(amount(g)) + ' บาท'),
              h('small', {}, (s.spent ? fmt.num((amount(g) / s.spent) * 100, 1) : '0') + '% ของยอดรวม'),
              h(
                'small',
                {},
                g.priorCount || g.previousDonationCount
                  ? 'เทียบปีก่อน ' + signed(delta(g)) + ' บาท'
                  : 'ไม่มีข้อมูลปีก่อน',
              ),
            ),
          ),
      ),
      muted(
        !comparable.length
          ? 'ยังไม่มีกลุ่มที่มีข้อมูลทั้งสองปีให้เปรียบเทียบ'
          : delta(rise) > 0
            ? 'ในกลุ่มที่มีข้อมูลทั้งสองปี ' + rise.name + ' เพิ่มมากที่สุด ' + money(delta(rise)) + ' บาท'
            : 'กลุ่มที่มีข้อมูลทั้งสองปีมียอดเท่าเดิมหรือลดลง',
      ),
      h(
        'div',
        { class: 'cc-columns' },
        card(
          'ค่าใช้จ่ายรายเดือน (บาท)',
          s.months.map((n, i) =>
            h(
              'div',
              { class: 'cc-chart-row' },
              months[i],
              h(
                'i',
                { 'aria-hidden': true },
                h('b', { style: { width: (Math.abs(n || 0) / peak) * 100 + '%' } }),
              ),
              h('strong', {}, n === null ? '—' : money(n)),
            ),
          ),
          muted(
            s.current.length
              ? 'ยอดสูงสุดในเดือน ' +
                  months[s.months.indexOf(Math.max(...s.months.filter((n) => n !== null)))] +
                  ' · ไม่รวมบริจาครายปี ขีดหมายถึงยังไม่มีรายการ'
              : 'ยังไม่มีค่าใช้จ่ายรายเดือนในปีที่เลือก',
          ),
        ),
        card(
          'รายการที่ใช้จ่ายสูงสุด',
          s.top.length
            ? h(
                'ol',
                { class: 'cc-list' },
                s.top.map(([k, v]) =>
                  h(
                    'li',
                    {},
                    h('a', { href: path('detail', '', '', k) }, k),
                    h('strong', {}, money(v) + ' บาท'),
                  ),
                ),
              )
            : muted('ยังไม่มีรายการในปีที่เลือก'),
        ),
      ),
    ];
  }
  function detail(s) {
    const relevant = cats.filter((c) => !group || c.group_code === group);
    const picked = s.current.filter(
      (r) =>
        (!group || relevant.some((c) => c.code === r.category_code)) &&
        (!category || r.category_code === category),
    );
    const items = unique(picked.map((r) => r.item));
    const rows = picked.filter((r) => !item || r.item === item);
    const codes = unique(rows.map((r) => r.company_code));
    const headers = ['เดือน', ...codes, 'รวม (บาท)'];
    const matrix = months.map((m, i) => {
      const monthly = rows.filter((r) => r.month === i + 1);
      const value = (rs) => (rs.length ? totalCost(rs) / 100 : null);
      return [m, ...codes.map((c) => value(monthly.filter((r) => r.company_code === c))), value(monthly)];
    });
    matrix.push([
      'รวม',
      ...codes.map((c) => totalCost(rows.filter((r) => r.company_code === c)) / 100),
      totalCost(rows) / 100,
    ]);
    return [
      h(
        'div',
        { class: 'cc-toolbar' },
        select('กลุ่ม', [['', 'ทุกกลุ่ม'], ...groups.map((g) => [g.code, g.name])], group, (v) =>
          jump('detail', v),
        ),
        select(
          'หมวด',
          [['', 'ทุกหมวด'], ...relevant.filter((c) => c.code !== 'donations').map((c) => [c.code, c.name])],
          category,
          (v) => jump('detail', group, v),
        ),
        select('รายการ', [['', 'ทุกรายการ'], ...items.map((s) => [s, s])], item, (v) =>
          jump('detail', group, category, v),
        ),
      ),
      card(
        'ยอดรายเดือนแยกบริษัท (บาท)',
        h(
          'div',
          { class: 'cc-actions' },
          btn('ส่งออกตาราง CSV', () => download('ค่าใช้จ่าย-' + year, headers, matrix)),
          btn('พิมพ์', () => window.print()),
        ),
        table(
          headers,
          matrix.map((r) => r.map((v, i) => (!i ? v : v === null ? '—' : fmt.money(v)))),
          headers.map((_, i) => i).slice(1),
        ),
      ),
      card(
        'ยอดตามหมวด',
        table(
          ['หมวด', 'จำนวนรายการ', 'บาท'],
          relevant
            .filter((c) => c.code !== 'donations' && (!category || c.code === category))
            .map((c) => {
              const bucket = rows.filter((r) => r.category_code === c.code);
              return [
                btn(c.name, () => jump('detail', c.group_code, c.code)),
                bucket.length,
                money(totalCost(bucket)),
              ];
            }),
          [1, 2],
        ),
      ),
      btn('เปิดรายการที่ใช้คำนวณ', () => jump('entries', group, category, item)),
    ];
  }
  function ledger(s) {
    const relevant = cats.filter((c) => c.code !== 'donations' && (!group || c.group_code === group));
    const rows = s.current
      .filter(
        (r) =>
          relevant.some((c) => c.code === r.category_code) &&
          (!category || r.category_code === category) &&
          (!item || r.item === item),
      )
      .sort(
        (a, b) =>
          b.month - a.month ||
          a.company_code.localeCompare(b.company_code) ||
          a.item.localeCompare(b.item, 'th') ||
          a.id.localeCompare(b.id),
      );
    const headers = ['เดือน', 'บริษัท', 'หมวด', 'รายการ', 'ผู้ขาย / บริการ', 'ยอด (บาท)', 'หมายเหตุ'];
    const values = (r) => [
      months[r.month - 1],
      r.company_code,
      categoryName(r.category_code),
      r.item,
      r.supplier,
      r.amount,
      r.note,
    ];
    const last = Math.max(0, Math.ceil(rows.length / 40) - 1);
    page = Math.min(page, last);
    preparePrint = () => {
      const box = root.querySelector('.cc-print-all');
      if (box) box.replaceChildren(table(headers, rows.map(values), [5]));
    };
    return [
      h(
        'div',
        { class: 'cc-toolbar' },
        select('หมวด', [['', 'ทุกหมวด'], ...relevant.map((c) => [c.code, c.name])], category, (v) =>
          jump('entries', group, v),
        ),
        write ? btn('เพิ่มยอดรายเดือน', () => edit(), true) : null,
        btn('ส่งออก CSV', () => download('รายการค่าใช้จ่าย-' + year, headers, rows.map(values))),
        item ? btn(item + ' · ล้างรายการ', () => jump('entries', group, category)) : null,
        btn('พิมพ์', () => window.print()),
      ),
      card(
        rows.length + ' รายการ · ' + money(totalCost(rows)) + ' บาท',
        h(
          'div',
          { class: 'cc-screen-only' },
          table(
            [...headers, ...(write ? [''] : [])],
            rows.slice(page * 40, (page + 1) * 40).map((r) => {
              const vals = values(r);
              vals[5] = fmt.money(r.amount);
              return [...vals, ...(write ? [btn('แก้ไข', () => edit(r))] : [])];
            }),
            [5],
          ),
        ),
        h('div', { class: 'cc-print-all' }),
        last > 0
          ? h(
              'div',
              { class: 'cc-actions' },
              page > 0
                ? btn('ก่อนหน้า', () => {
                    page--;
                    draw();
                  })
                : null,
              page + 1 + ' / ' + (last + 1),
              page < last
                ? btn('ถัดไป', () => {
                    page++;
                    draw();
                  })
                : null,
            )
          : null,
      ),
    ];
  }
  function donationPage(s) {
    if (!cats.some((c) => c.code === 'donations')) return muted('บัญชีนี้ไม่มีสิทธิ์อ่านยอดบริจาค');
    const headers = [
      'บริษัท',
      'ประมาณการ',
      'ทั่วไป',
      'การศึกษาและกีฬา',
      'บริจาครวม',
      'เหลือตามประมาณการ',
      'เหลือตามเอกสาร',
    ];
    const values = s.donated.map((r) => [
      r.company_code,
      r.estimate,
      r.general,
      r.education,
      donationUsed(r) / 100,
      r.estimate == null ? null : (cents(r.estimate) - donationUsed(r)) / 100,
      r.reported_remaining,
    ]);
    return [
      card(
        'ยอดบริจาคประจำปี ' + year,
        muted('ตามหมายเหตุในทะเบียนเดิม การบริจาคทั่วไปหักได้ไม่เกิน 2% ของกำไรสุทธิ'),
        muted('คงเหลือตามประมาณการ = ประมาณการ − บริจาคทั่วไป − การศึกษาและกีฬา เทียบกับคงเหลือที่บันทึกในเอกสาร'),
        h(
          'div',
          { class: 'cc-actions' },
          write ? btn('เพิ่มยอดบริจาค', () => donationForm(), true) : null,
          btn('ส่งออก CSV', () => download('บริจาค-' + year, headers, values)),
          btn('พิมพ์', () => window.print()),
        ),
        table(
          [...headers, ...(write ? [''] : [])],
          values.map((r, i) => [
            ...r.map((v, j) => (j === 0 ? v : v == null ? '—' : fmt.money(v))),
            ...(write ? [btn('แก้ไข', () => donationForm(s.donated[i]))] : []),
          ]),
          [1, 2, 3, 4, 5, 6],
        ),
      ),
      reference.length
        ? h(
            'details',
            { class: 'cc-card' },
            h('summary', {}, 'ตารางประกอบจากต้นฉบับ · ทุกปีและบริษัท'),
            muted('เก็บลำดับและข้อความเดิม แยกจากยอดบริจาคข้างต้น'),
            table(
              ['แถว', ...Array.from({ length: 7 }, (_, i) => String.fromCharCode(77 + i))],
              reference.map((r) => [r.source_row, ...r.cells]),
            ),
          )
        : null,
    ];
  }
  function settings() {
    const editType = (category, row = null) => {
      const types = category ? 'erp_cost_categories' : 'erp_cost_groups';
      return form(
        (row ? 'แก้ไข' : 'เพิ่ม') + (category ? 'หมวด' : 'กลุ่ม'),
        types,
        row,
        [
          ...(category ? [drop('group_code', 'กลุ่ม', options(groups))] : []),
          textField('name', 'ชื่อ'),
          fld('sort_order', 'ลำดับ', { type: 'number', step: 1, required: true }),
          fld('hidden', 'ซ่อนจากตัวเลือกเพิ่มรายการ', { type: 'checkbox' }),
          ...(category
            ? [
                fld('restricted', 'จำกัดสิทธิ์เฉพาะผู้ได้รับอนุญาต', {
                  type: 'checkbox',
                  disabled: row?.code === 'salary',
                }),
              ]
            : []),
        ],
        { sort_order: 100 },
        { code: crypto.randomUUID() },
        'code',
      );
    };
    async function editAccess() {
      const choices = cats.filter((c) => c.restricted);
      const result = await openForm({
        title: 'สิทธิ์อ่านหมวดจำกัด',
        fields: [
          drop(
            'user_id',
            'บัญชีผู้ใช้',
            users
              .filter((u) => u.role !== 'admin')
              .map((u) => ({ value: u.id, label: u.name + ' · ' + u.role })),
          ),
          drop('category_code', 'หมวด', options(choices)),
          drop('action', 'สิทธิ์', [
            { value: 'grant', label: 'อนุญาตให้อ่าน' },
            { value: 'revoke', label: 'ถอนสิทธิ์' },
          ]),
        ],
        onSubmit: async (v) => {
          const old = access.find((a) => a.user_id === v.user_id && a.category_code === v.category_code);
          const allowed = v.action === 'grant';
          if (old) {
            const saved = await run(
              sb
                .from('erp_cost_access')
                .update({ allowed })
                .eq('user_id', v.user_id)
                .eq('category_code', v.category_code)
                .eq('updated_at', old.updated_at)
                .select('user_id'),
            );
            if (!saved.length) throw Error('สิทธิ์ถูกแก้ไขแล้ว กรุณาเปิดข้อมูลล่าสุด');
          } else if (allowed)
            await run(
              sb
                .from('erp_cost_access')
                .insert({ user_id: v.user_id, category_code: v.category_code, allowed }),
            );
        },
      });
      if (result) await load();
    }
    return [
      card(
        'กลุ่มค่าใช้จ่าย',
        btn('เพิ่มกลุ่ม', () => editType(false)),
        table(
          ['ลำดับ', 'ชื่อกลุ่ม', 'สถานะ', ''],
          groups.map((g) => [
            g.sort_order,
            g.name,
            g.hidden ? 'ซ่อน' : 'แสดง',
            btn('แก้ไข', () => editType(false, g)),
          ]),
        ),
      ),
      card(
        'หมวดค่าใช้จ่าย',
        btn('เพิ่มหมวด', () => editType(true)),
        table(
          ['กลุ่ม', 'ลำดับ', 'หมวด', 'สถานะ', 'สิทธิ์', ''],
          cats.map((c) => [
            groups.find((g) => g.code === c.group_code)?.name,
            c.sort_order,
            c.name,
            c.hidden ? 'ซ่อน' : 'แสดง',
            c.restricted ? 'จำกัด' : 'ตามสิทธิ์การเงิน',
            btn('แก้ไข', () => editType(true, c)),
          ]),
        ),
      ),
      card(
        'บัญชีที่ได้รับสิทธิ์อ่านหมวดจำกัด',
        muted('ผู้ดูแลอ่านได้ทุกหมวด บัญชีอื่นต้องได้รับอนุญาตและเปิดเมนูค่าใช้จ่ายบริษัท'),
        btn('ให้หรือถอนสิทธิ์', editAccess),
        table(
          ['บัญชี', 'หมวด'],
          access
            .filter((a) => a.allowed)
            .map((a) => [
              users.find((u) => u.id === a.user_id)?.name || 'บัญชีที่ไม่ใช้งาน',
              categoryName(a.category_code),
            ]),
        ),
      ),
    ];
  }
  function draw() {
    const s = scope(),
      all = [...entries, ...donations];
    root.replaceChildren();
    pageHeader(root, {
      title: 'ค่าใช้จ่ายบริษัท',
      subtitle: 'ทะเบียนยอดรายเดือนสำหรับวิเคราะห์ต้นทุน ส่วนหน้า «ค่าใช้จ่าย» บันทึกเอกสารจ่ายที่ใช้คำนวณเงินออก',
    });
    const years = unique([year, currentYear, ...all.map((r) => r.year_be)]).reverse();
    const toolbar = h(
      'div',
      { class: 'cc-toolbar' },
      select(
        'ปี พ.ศ.',
        years.map((y) => [y, y]),
        year,
        (v) => {
          year = Number(v);
          jump(view, group, category);
        },
      ),
      select(
        'บริษัท',
        [['', 'ทุกบริษัท'], ...unique(all.map((r) => r.company_code)).map((c) => [c, c])],
        company,
        (v) => {
          company = v;
          jump(view, group, category);
        },
      ),
    );
    root.append(
      h(
        'nav',
        { class: 'cc-tabs', 'aria-label': 'มุมมองค่าใช้จ่าย' },
        allowedTabs.map((v) =>
          h('a', { class: 'btn', href: path(v), 'aria-current': v === view ? 'page' : null }, tabs[v]),
        ),
      ),
    );
    if (view !== 'settings')
      root.append(
        toolbar,
        muted(
          'แสดงเฉพาะหมวดที่บัญชีนี้อ่านได้' +
            (!cats.some((c) => c.code === 'salary') ? ' ยอดรวมไม่รวมเงินเดือนและผลตอบแทน' : ''),
        ),
        h('p', { class: 'cc-print-title' }, 'ปี ' + year + ' · ' + (company || 'ทุกบริษัท') + ' · ' + tabs[view]),
      );
    const content = { overview, detail, entries: ledger, donations: donationPage, settings }[view](s);
    root.append(h('div', { class: 'cc-page' }, content));
  }
  const beforePrint = () => preparePrint();
  window.addEventListener('beforeprint', beforePrint);
  await load();
  return () => {
    revision++;
    window.removeEventListener('beforeprint', beforePrint);
  };
}
