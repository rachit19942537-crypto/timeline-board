// sales module — placeholder. Owner: ChatGPT 1 (replace the page bodies; keep id, title, order and page ids).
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
  id: 'sales',
  title: 'ขาย',
  icon: '🧾',
  order: 20,
  pages: [
    { id: 'quotations', title: 'ใบเสนอราคา', mount: soon('ใบเสนอราคา', 'ออกใบเสนอราคา ติดตามผล และพิมพ์เอกสาร', ['เลขที่เอกสารอัตโนมัติ (QT)', 'รายการสินค้า ส่วนลด และ VAT คำนวณให้', 'สถานะ: ร่าง · ส่งแล้ว · ได้งาน · ไม่ได้งาน', 'พิมพ์เป็น PDF ขนาด A4']) },
    { id: 'customers', title: 'ลูกค้า', mount: soon('ลูกค้า', 'ทะเบียนลูกค้าและผู้ติดต่อ', ['ชื่อ ที่อยู่ เลขผู้เสียภาษี ผู้ติดต่อ', 'ค้นหาและเปิด/ปิดการใช้งาน']) },
    { id: 'products', title: 'สินค้า/บริการ', mount: soon('สินค้า/บริการ', 'รายการสินค้าและบริการที่ใช้ในเอกสาร', ['รหัส ชื่อ หน่วย ราคาทุน ราคาขาย', 'ผูกกับผู้ขายหลัก']) },
  ],
};
