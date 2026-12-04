// finance module — placeholder. Owner: Claude 1 (replace the page bodies; keep id, title, order and page ids).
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
  id: 'finance',
  title: 'การเงิน',
  icon: '💰',
  order: 40,
  pages: [
    { id: 'invoices', title: 'ใบแจ้งหนี้', mount: soon('ใบแจ้งหนี้', 'ออกใบแจ้งหนี้และติดตามยอดค้างชำระ', ['เลขที่เอกสารอัตโนมัติ (INV)', 'VAT และภาษีหัก ณ ที่จ่าย คำนวณให้', 'ออกจากงวดงานของโครงการได้']) },
    { id: 'receipts', title: 'รับชำระเงิน', mount: soon('รับชำระเงิน', 'บันทึกการรับเงินจากลูกค้า', ['ตัดยอดใบแจ้งหนี้อัตโนมัติ', 'วิธีชำระ: โอน · เช็ค · เงินสด']) },
    { id: 'expenses', title: 'ค่าใช้จ่าย', mount: soon('ค่าใช้จ่าย', 'บันทึกค่าใช้จ่ายของบริษัทและโครงการ', ['แยกหมวดและผูกกับโครงการ', 'สถานะจ่ายแล้ว/ค้างจ่าย']) },
    { id: 'profit', title: 'รายงานกำไร', mount: soon('รายงานกำไร', 'กำไรขั้นต้นของแต่ละโครงการ', ['รายรับที่ออกใบแจ้งหนี้และที่รับจริง', 'ต้นทุนสั่งซื้อ นำเข้า และค่าใช้จ่าย']) },
  ],
};
