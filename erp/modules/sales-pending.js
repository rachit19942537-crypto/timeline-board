import { sb, h, fmt, dbError, confirmBox, openModal, toast } from '../core.js';
import { duplicateCheck, invoiceTotal } from '../sales-pending-data.js';

const button = (label, click, primary = false) => h('button', {
  type: 'button', class: primary ? 'btn primary' : 'btn', onclick: click,
}, label);

export function pendingInvoices({admin, history, refresh}) {
  const host = h('div', {class: 'sh-pending'});
  let records = [], showSkipped = false, modal, busy = false, version = 0, stopped = false;
  const subtotal = rows => fmt.money(invoiceTotal(rows));
  const amount = value => fmt.money(value);
  function open(skipped) {
    showSkipped = skipped;
    modal = openModal({title: 'ใบแจ้งหนี้รอเข้ายอดขาย', size: 'wide'});
    drawDialog();
  }
  function draw() {
    const queue = records.filter(r => !r.skipped);
    host.replaceChildren();
    if (queue.length) host.append(button(
      'มี ' + fmt.num(queue.length) + ' ใบแจ้งหนี้รอเข้ายอดขาย · รวม VAT ' + subtotal(queue) + ' บาท',
      () => open(false), true));
    if (records.some(r => r.skipped)) host.append(button('ดูใบแจ้งหนี้ที่ข้ามไว้', () => open(true)));
    if (modal?.box.isConnected) drawDialog();
  }
  async function change(action, rows) {
    if (!admin || busy || !rows.length) return;
    busy = true;
    try {
      if (action === 'confirm') {
        const suspect = duplicateCheck(history());
        const flagged = rows.filter(suspect).length;
        const question = 'เข้าทะเบียน ' + fmt.num(rows.length) + ' ใบ รวม VAT ' + subtotal(rows) + ' บาท?' +
          (flagged ? '\nอาจซ้ำกับทะเบียนเดิม ' + flagged + ' ใบ' : '');
        if (!await confirmBox(question, {okText:'ยืนยันเข้ายอดขาย'}) || stopped) return;
      }
      modal.body.querySelectorAll('button').forEach(b => b.disabled = true);
      const {data, error} = await sb.rpc('erp_sales_pending_apply', {p_action:action, p_ids:rows.map(r => r.invoice_id)});
      if (error) throw error;
      if (stopped) return;
      toast(({confirm:'เข้ายอดขายแล้ว ',skip:'ข้ามแล้ว ',restore:'นำกลับแล้ว '})[action] + fmt.num(data) + ' ใบ');
      if (action === 'confirm') await refresh();
      await load();
    } catch (err) {
      if (!stopped) toast('บันทึกไม่สำเร็จ · ' + dbError(err));
    } finally {
      busy = false;
      if (!stopped && modal?.box.isConnected) drawDialog();
    }
  }
  function drawDialog() {
    const queue = records.filter(r => r.skipped === showSkipped);
    const suspect = duplicateCheck(history());
    const nav = h('div', {class:'sp-controls'});
    for (const [skipped, label] of [[false,'รอเข้ายอดขาย'],[true,'ที่ข้ามไว้']]) {
      const tab = button(label + ' (' + records.filter(r => r.skipped === skipped).length + ')', () => {
        showSkipped = skipped; drawDialog(); modal.body.querySelector('[aria-pressed="true"]').focus();
      }, skipped === showSkipped);
      tab.setAttribute('aria-pressed', String(skipped === showSkipped));
      nav.append(tab);
    }
    const body = modal.body;
    body.replaceChildren(nav);
    if (!queue.length) { body.append(h('p',{class:'dim'}, showSkipped ? 'ไม่มีใบแจ้งหนี้ที่ข้ามไว้' : 'ไม่มีใบแจ้งหนี้รอเข้ายอดขาย')); return; }
    const summary = h('div',{class:'sp-controls'}, h('strong',{},'รวม VAT ' + subtotal(queue) + ' บาท'));
    if (admin && !showSkipped) summary.append(button('เข้าทั้งหมด', () => change('confirm',queue), true));
    body.append(summary, h('p',{class:'dim'},'ใบแจ้งหนี้เก็บยอดรวม VAT ส่วนยอดสุทธิหลังหักภาษีไม่ได้เก็บไว้ในต้นทาง'));
    const cards = h('div',{class:'sp-invoices'});
    for (const row of queue) {
      const heading = h('header',{},h('strong',{},row.invoice_no),' · ',fmt.date(row.bill_date));
      if (suspect(row)) heading.append(h('span',{class:'badge amber'},'อาจซ้ำ'));
      const card = h('article',{class:'sp-invoice'},heading,h('div',{},row.company_code,' · ',row.customer),
        h('div',{class:'dim'},[row.job_no,row.project_name].filter(Boolean).join(' · ') || 'ไม่ระบุโครงการ'));
      const amounts = h('dl');
      for (const [title, value] of [['ก่อน VAT',row.subtotal],['VAT',row.vat],['รวม VAT',row.total],['สุทธิหลังหักภาษี',null]]) {
        amounts.append(h('div',{},h('dt',{},title),h('dd',{},amount(value))));
      }
      card.append(amounts);
      if (admin) card.append(showSkipped ? button('นำกลับ', () => change('restore',[row])) :
        h('div',{class:'sp-controls'},button('เข้ายอดขาย', () => change('confirm',[row])),button('ข้าม', () => change('skip',[row]))));
      cards.append(card);
    }
    body.append(cards);
  }
  async function load() {
    const token = ++version;
    const loaded = [];
    try {
      for (let start=0; ; start+=500) {
        const {data,error} = await sb.rpc('erp_sales_pending_list').order('bill_date').order('invoice_id').range(start,start+499);
        if (error) throw error;
        loaded.push(...data);
        if (data.length < 500) break;
      }
      if (!stopped && token === version) { records = loaded; draw(); }
    } catch (err) {
      if (stopped || token !== version) return;
      records = []; draw();
      if (!['PGRST202','42883'].includes(err.code)) host.replaceChildren(button('โหลดใบแจ้งหนี้รอเข้าไม่สำเร็จ · ลองใหม่',load));
    }
  }
  return { host, load, stop() { stopped = true; modal?.close(); } };
}
