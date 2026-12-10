import { cardPeek } from '../card-peek.js';
// "งานนี้" on the project page: everything that hangs on the job in one place — purchase orders (new ones by
// project, the old history by job number), income register rows and letters of guarantee, each with its own total
// and a link to the record. Read only. Every block follows the menu right of the page it comes from: a person
// without the finance menu does not see the income and LG blocks (and the database would not give the rows either).
import { h, sb, user, fmt, dbError } from '../core.js';
import { routeAllowed } from '../nav.js';
import { poBaht } from '../report-values.js';
import { incomeSummary, guaranteeSummary, historySummary, JOB_HINT } from '../job-link.js';

const FIRST = 8; // rows shown before "แสดงทั้งหมด"
const money = (v) => (v == null ? '—' : fmt.money(v));
const baht = (v) => money(v) + ' บาท';

function rowsTable(headings, rows, cells) {
  const body = h('tbody');
  const draw = (all) => body.replaceChildren(...(all ? rows : rows.slice(0, FIRST)).map((r) =>
    h('tr', null, cells(r).map((v, i) => h('td', { 'data-label': headings[i][0], class: headings[i][1] || null }, v ?? '—')))));
  draw(false);
  const more = rows.length > FIRST
    ? h('button', { class: 'btn small', type: 'button', onclick: () => { draw(true); more.remove(); } }, `แสดงทั้งหมด (${rows.length})`)
    : null;
  return h('div', null,
    h('div', { class: 'table-wrap' }, h('table', { class: 'table pj-job-table' },
      h('thead', null, h('tr', null, headings.map(([label, cls]) => h('th', { scope: 'col', class: cls || null }, label)))), body)),
    more);
}

const block = (title, link) => {
  const sum = h('div', { class: 'pj-job-sum' }), body = h('div', { class: 'pj-job-rows' }, h('span', { class: 'muted' }, 'กำลังโหลด…'));
  const el = h('div', { class: 'pj-job-block' }, h('div', { class: 'pj-job-head' }, h('h4', null, title), link || null), sum, body);
  return { el, sum, body, fail: (error) => body.replaceChildren(h('span', { class: 'muted' }, dbError(error))) };
};
function figure(label, value, tone = '') {
  const tile = h('span', {class:'pj-job-fig' + (tone ? ' '+tone : '')},h('small',null,label),h('b',{class:'num'},value));
  return cardPeek(tile, () => {
    const group = tile.closest('.pj-job-block'), list = group.querySelector('.pj-job-rows');
    return { title:label, value, detail:group.querySelector('h4').textContent,
      facts:[...group.querySelectorAll('.pj-job-fig')].map(el=>[el.querySelector('small').textContent,el.querySelector('b').textContent]),
      rows:[...list.querySelectorAll('tbody tr')].map(tr=>[tr.cells[0].textContent,tr.cells[tr.cells.length-1].textContent]),
      onAll:()=>list.scrollIntoView({block:'nearest'}), actionLabel:'ดูรายการของงานนี้' };
  });
}

// project = the erp_projects row; purchaseOrders = its live POs (already loaded by the page);
// supplierName(id), issuerBadge(companyId), poStatus(status) come from the project page; alive() = page still open.
export function projectJobSection({ project, purchaseOrders, supplierName, issuerBadge, poStatus, alive }) {
  const me = user();
  const seePo = ['quotation-purchase/domestic', 'quotation-purchase/import', 'purchase/orders'].some((r) => routeAllowed(me, r));
  const seeHistory = routeAllowed(me, 'quotation-purchase/history');
  const seeIncome = routeAllowed(me, 'finance/income-register');
  const seeLg = routeAllowed(me, 'finance/guarantees');
  const job = project.job_no || '';
  const section = h('section', { class: 'card pad-0 pj-job' },
    h('div', { class: 'card-head' }, h('h3', null, 'งานนี้'),
      job ? h('span', { class: 'job-tag', title: 'เลขจ๊อบของโครงการนี้' }, 'เลขจ๊อบ ' + job)
        : h('span', { class: 'note' }, 'ยังไม่มีเลขจ๊อบ')));
  const bodyEl = h('div', { class: 'card-body pj-job-body' });
  section.append(bodyEl);
  if (!job) bodyEl.append(h('p', { class: 'help' },
    'เมื่อได้งานแล้ว ใส่เลขจ๊อบที่ “แก้ไขโครงการ” (' + JOB_HINT + ') รายการรับเงินและประวัติสั่งซื้อเก่าที่ใช้เลขเดียวกันจะมาแสดงที่นี่เอง'));
  if (!seePo && !seeHistory && !seeIncome && !seeLg) {
    bodyEl.append(h('p', { class: 'muted' }, 'บัญชีนี้ไม่มีสิทธิ์เมนูจัดซื้อหรือการเงิน จึงไม่มีรายการให้แสดง'));
    return section;
  }

  // ---- purchase orders: the new ones of the project, then the old history that carries the job number
  if (seePo || seeHistory) {
    const b = block('ใบสั่งซื้อ');
    bodyEl.append(b.el);
    const live = seePo ? purchaseOrders : [];
    const counted = live.filter((o) => o.status !== 'cancelled');
    const values = counted.map(poBaht);
    const newTotal = values.reduce((sum, v) => sum + Math.round((v || 0) * 100), 0) / 100;
    const noBaht = values.filter((v) => v == null).length;
    const openPo = routeAllowed(me, 'purchase/orders');
    const draw = (history) => {
      const figures = [];
      if (seePo) figures.push(figure(`ใบสั่งซื้อ ${counted.length} ใบ`, baht(newTotal)));
      if (history) figures.push(figure(`ประวัติเก่า ${history.count} รายการ`, baht(history.net)));
      if (seePo && history) figures.push(figure('รวมสั่งซื้อของงาน', baht(Math.round((newTotal + history.net) * 100) / 100), 'strong'));
      const notes = [
        live.length > counted.length && `ไม่รวมใบที่ยกเลิก ${live.length - counted.length} ใบ`,
        noBaht && `${noBaht} ใบเป็นเงินต่างประเทศที่ยังไม่มีอัตราแลกเปลี่ยน จึงยังไม่นับในยอด`,
        history?.noNet && `ประวัติเก่า ${history.noNet} รายการไม่มียอดเป็นบาท จึงไม่นับในยอด`,
        history?.shared && `ประวัติเก่า ${history.shared} รายการใช้ร่วมหลายงาน นับเต็มจำนวนในทุกงาน`,
      ].filter(Boolean);
      b.sum.replaceChildren(...figures, ...(notes.length ? [h('small', { class: 'pj-job-note' }, notes.join(' · '))] : []));
      const parts = [];
      if (live.length) parts.push(rowsTable(
        [['เลขที่ใบสั่งซื้อ'], ['วันที่'], ['ผู้ขาย'], ['สถานะ'], ['ยอดรวม', 'right']], live,
        (o) => [
          h('span', { class: 'num', style: 'white-space:nowrap' }, issuerBadge(o.company_id), ' ',
            openPo ? h('a', { href: '#/purchase/orders/' + o.id }, o.doc_no) : o.doc_no),
          fmt.date(o.doc_date), supplierName(o.supplier_id), poStatus(o.status),
          money(o.total) + ((o.currency || 'THB') === 'THB' ? '' : ' ' + o.currency),
        ]));
      if (history?.count) parts.push(h('h5', { class: 'pj-job-sub' }, 'ประวัติการสั่งซื้อเก่า (ตามเลขจ๊อบ ' + job + ')'), rowsTable(
        [['เลขที่'], ['วันที่'], ['ผู้ขาย'], ['งานในใบ'], ['ยอดสุทธิ (บาท)', 'right']], history.rows,
        (r) => [
          h('a', { class: 'num', href: '#/quotation-purchase/history/doc/' + encodeURIComponent(r.id) }, r.po || 'ไม่มีเลขที่'),
          r.doc_date ? fmt.date(r.doc_date) : r.source_date || '—', r.vendor || '—', r.job || '—', money(r.net),
        ]));
      b.body.replaceChildren(...(parts.length ? parts : [h('span', { class: 'muted' },
        job || !seeHistory ? 'ยังไม่มีใบสั่งซื้อของงานนี้' : 'ยังไม่มีใบสั่งซื้อของโครงการนี้ · ประวัติเก่าจะแสดงเมื่อโครงการมีเลขจ๊อบ')]));
    };
    if (seeHistory && job) {
      draw(null);
      sb.rpc('erp_job_history', { p_job: job }).then(({ data, error }) => {
        if (!alive()) return;
        if (error) {
          draw(null);
          b.body.append(h('p', { class: 'muted' }, 'อ่านประวัติการสั่งซื้อเก่าไม่ได้: ' + dbError(error)));
        } else draw(historySummary(data || [], job));
      });
    } else draw(null);
  }

  // ---- income register rows linked to the project (the database links a row by its job number)
  if (seeIncome) {
    const b = block('รายการรับเงิน', h('a', { href: '#/finance/income-register' }, 'เปิดทะเบียนรับเงินตามงาน'));
    bodyEl.append(b.el);
    sb.from('erp_income_jobs').select('id,fiscal_label,agency,division,item,total,received,status,job_no,received_date_text')
      .eq('project_id', project.id).is('deleted_at', null).order('fiscal_year', { ascending: false }).order('sort_order').limit(500)
      .then(({ data, error }) => {
        if (!alive()) return;
        if (error) return b.fail(error);
        if (!data.length) return b.body.replaceChildren(h('span', { class: 'muted' },
          job ? 'ยังไม่มีรายการรับเงินที่ใช้เลขจ๊อบ ' + job : 'ยังไม่มีรายการรับเงินที่ผูกกับโครงการนี้'));
        const s = incomeSummary(data);
        b.sum.replaceChildren(figure('ยอดเต็ม', baht(s.total)), figure('รับแล้ว', baht(s.received), 'good'),
          figure('คงค้าง', baht(s.outstanding), s.outstanding > 0 ? 'warn' : ''),
          figure('รับแล้วคิดเป็น', s.percent == null ? '—' : s.percent + '%'),
          ...(s.noTotal ? [h('small', { class: 'pj-job-note' }, `${s.noTotal} รายการยังไม่มียอดเต็ม จึงนับเป็น 0`)] : []));
        b.body.replaceChildren(rowsTable(
          [['เลขจ๊อบ'], ['รายการ'], ['หน่วยงาน'], ['ยอดเต็ม', 'right'], ['รับแล้ว', 'right'], ['คงค้าง', 'right'], ['สถานะ']], data,
          (r) => [
            h('span', { class: 'num' }, r.job_no || '—'), r.item || '—', [r.agency, r.division].filter(Boolean).join(' · ') || '—',
            money(r.total), money(r.received), r.total == null ? '—' : money(Math.max(0, Math.round((r.total - r.received) * 100) / 100)),
            r.status,
          ]));
      });
  }

  // ---- letters of guarantee of the project
  if (seeLg) {
    const b = block('หนังสือค้ำประกัน (LG)', h('a', { href: '#/finance/guarantees/list/project/' + project.id }, 'เปิดในทะเบียนหนังสือค้ำ'));
    bodyEl.append(b.el);
    sb.from('erp_guarantees').select('id,company_code,letter_no,subject,guarantee_amount,end_date,returned,returned_date')
      .eq('project_id', project.id).is('deleted_at', null).order('end_date').order('id').limit(500)
      .then(({ data, error }) => {
        if (!alive()) return;
        if (error) return b.fail(error);
        if (!data.length) return b.body.replaceChildren(h('span', { class: 'muted' }, 'ยังไม่มีหนังสือค้ำที่เชื่อมกับโครงการนี้'));
        const s = guaranteeSummary(data), today = fmt.today();
        b.sum.replaceChildren(figure(`ยังไม่คืน ${s.open} ฉบับ`, baht(s.held), s.open ? 'warn' : ''),
          figure(`คืนแล้ว ${s.count - s.open} ฉบับ`, baht(s.returned), 'good'));
        b.body.replaceChildren(rowsTable(
          [['หนังสือ / เรื่อง'], ['วงเงินค้ำ (บาท)', 'right'], ['วันหมดอายุ'], ['คืนแล้วหรือยัง']], data,
          (r) => [
            h('a', { href: '#/finance/guarantees/' + r.id }, [r.company_code, r.letter_no || 'ยังไม่มีเลขหนังสือ', r.subject].filter(Boolean).join(' · ')),
            money(r.guarantee_amount), r.end_date ? fmt.date(r.end_date) : '—',
            r.returned ? h('span', { class: 'badge green' }, 'คืนแล้ว' + (r.returned_date ? ' ' + fmt.date(r.returned_date) : ''))
              : h('span', { class: 'badge ' + (r.end_date && r.end_date < today ? 'red' : 'amber') }, r.end_date && r.end_date < today ? 'ยังไม่คืน · เลยวันหมดอายุ' : 'ยังไม่คืน'),
          ]));
      });
  }
  return section;
}
