// Home dashboard: a few live counts with links into the modules.
import { sb, user, h, fmt, toast, dbError, pageHeader, ROLE_LABEL } from '../core.js';

const CARDS = [
  { icon: '📁', label: 'โครงการที่กำลังทำ', hint: 'วางแผน + ดำเนินการ', to: 'projects/list', table: 'erp_projects', status: ['planning', 'active'] },
  { icon: '🧾', label: 'ใบเสนอราคารอผล', hint: 'ร่าง + ส่งแล้ว', to: 'sales/quotations', table: 'erp_quotations', status: ['draft', 'sent'] },
  { icon: '🛒', label: 'ใบสั่งซื้อค้างรับ', hint: 'สั่งแล้ว + รับบางส่วน', to: 'purchase/orders', table: 'erp_purchase_orders', status: ['ordered', 'partial'] },
  { icon: '🚢', label: 'Shipment ระหว่างทาง', hint: 'จองแล้ว · ระหว่างทาง · ศุลกากร', to: 'purchase/shipments', table: 'erp_shipments', status: ['booked', 'in_transit', 'customs'] },
  { icon: '💰', label: 'ใบแจ้งหนี้ค้างชำระ', hint: 'ออกแล้ว + ชำระบางส่วน', to: 'finance/invoices', table: 'erp_invoices', status: ['issued', 'partial'] },
  { icon: '👥', label: 'ลูกค้า', hint: 'ในทะเบียนลูกค้า', to: 'sales/customers', table: 'erp_customers' },
  { icon: '🗓️', label: 'งานใน Timeline', hint: 'แผนงานบนบอร์ด', to: 'timeline/board', table: 'tasks' },
];

async function countRows(card) {
  let q = sb.from(card.table).select('*', { count: 'exact', head: true });
  if (card.status) q = q.in('status', card.status);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

function mount(el, ctx) {
  const u = user();
  let alive = true;
  pageHeader(el, {
    title: `สวัสดี คุณ${u.name}`,
    subtitle: `วันนี้ ${fmt.date(fmt.today())} · สิทธิ์ของคุณ: ${ROLE_LABEL[u.role] || u.role}`,
    actions: [{ label: 'รีเฟรช', icon: '↻', onClick: () => ctx.navigate('home/dashboard') }],
  });

  const grid = h('div', { class: 'grid' });
  const tip = h('div', { class: 'card', style: 'margin-top:16px', hidden: true },
    h('h3', null, 'เริ่มต้นใช้งาน'),
    h('ol', { style: 'margin:0;padding-left:20px;line-height:2' },
      h('li', null, 'ตรวจข้อมูลบริษัทที่ ', h('a', { href: '#/admin/company' }, 'ตั้งค่า › ข้อมูลบริษัท'), ' (ใช้เป็นหัวกระดาษของเอกสาร)'),
      h('li', null, 'เพิ่มผู้ใช้งานที่ ', h('a', { href: '#/admin/users' }, 'ตั้งค่า › ผู้ใช้ระบบ')),
      h('li', null, 'เพิ่มลูกค้าและสินค้า/บริการ แล้วเริ่มออกใบเสนอราคา'),
      h('li', null, 'เมื่อได้งาน สร้างโครงการ แบ่งงวดงาน แล้วออกใบแจ้งหนี้ตามงวด')));
  el.append(grid, tip);

  const cells = CARDS.map((card) => {
    const value = h('div', { class: 'v' }, h('span', { class: 'spinner' }));
    grid.append(h('a', { class: 'card stat', href: '#/' + card.to },
      h('div', { class: 'k' }, h('span', null, card.icon), h('span', null, card.label)), value, h('div', { class: 'd' }, card.hint)));
    return value;
  });

  Promise.allSettled(CARDS.map(countRows)).then((results) => {
    if (!alive) return;
    let firstError = null, erpTotal = 0;
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        cells[i].textContent = fmt.num(r.value);
        if (CARDS[i].table.startsWith('erp_')) erpTotal += r.value;
      } else {
        cells[i].textContent = '—';
        cells[i].title = dbError(r.reason);
        firstError = firstError || r.reason;
      }
    });
    if (firstError) toast('โหลดตัวเลขบางรายการไม่สำเร็จ: ' + dbError(firstError), 'err');
    else if (erpTotal === 0) tip.hidden = false;
  });

  return () => { alive = false; };
}

export default {
  id: 'home',
  title: 'ภาพรวม',
  icon: '🏠',
  order: 0,
  pages: [{ id: 'dashboard', title: 'ภาพรวม', mount }],
};
