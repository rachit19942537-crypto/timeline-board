// purchase module — placeholder. Owner: ChatGPT 2 (replace the page bodies; keep id, title, order and page ids).
import { h, pageHeader } from '../core.js';

function soon(title, subtitle, features) {
  return (el) => {
    pageHeader(el, { title, subtitle });
    el.append(h('div', { class: 'card empty' },
      h('div', { class: 'big' }, '🚧'),
      h('div', { class: 't' }, 'กำลังพัฒนา'),
      h('div', null, 'หน้านี้จะพร้อมใช้งานเร็ว ๆ นี้ สิ่งที่จะทำได้:'),
      h('ul', { style: 'display:inline-block;text-align:left;margin:12px 0 0;padding-left:20px;line-height:1.9' }, features.map((f) => h('li', null, f)))));
  };
}

export default {
  id: 'purchase',
  title: 'จัดซื้อ/นำเข้า',
  icon: '🚢',
  order: 30,
  pages: [
    { id: 'orders', title: 'ใบสั่งซื้อ', mount: soon('ใบสั่งซื้อ', 'สั่งซื้อจากผู้ขายในและต่างประเทศ', ['เลขที่เอกสารอัตโนมัติ (PO)', 'สกุลเงินและอัตราแลกเปลี่ยน', 'สถานะ: ร่าง · สั่งแล้ว · รับบางส่วน · รับครบ']) },
    { id: 'shipments', title: 'Shipment', mount: soon('Shipment', 'ติดตามการขนส่งและนำเข้า', ['ETD / ETA / วันที่ของถึงจริง', 'ค่าระวาง ภาษีนำเข้า และค่าใช้จ่ายอื่น', 'สถานะ: จองแล้ว · ระหว่างทาง · ศุลกากร · ถึงแล้ว']) },
    { id: 'suppliers', title: 'ผู้ขาย', mount: soon('ผู้ขาย', 'ทะเบียนผู้ขายและผู้ติดต่อ', ['ประเทศ สกุลเงิน ผู้ติดต่อ', 'ค้นหาและเปิด/ปิดการใช้งาน']) },
  ],
};
