// projects module — placeholder. Owner: Gemini 1 (replace the page bodies; keep id, title, order and page ids).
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
  id: 'projects',
  title: 'โครงการ',
  icon: '📁',
  order: 10,
  pages: [
    { id: 'list', title: 'รายการโครงการ', mount: soon('รายการโครงการ', 'โครงการทั้งหมด สถานะ มูลค่าสัญญา และผู้รับผิดชอบ', ['สร้างและแก้ไขโครงการ ผูกกับลูกค้าและใบเสนอราคา', 'ติดตามสถานะ: วางแผน · ดำเนินการ · พักงาน · เสร็จ', 'สรุปรายรับ–ต้นทุนของแต่ละโครงการ']) },
    { id: 'milestones', title: 'งวดงาน/ส่งมอบ', mount: soon('งวดงาน/ส่งมอบ', 'งวดงานของแต่ละโครงการ กำหนดส่ง และสถานะการส่งมอบ', ['แบ่งงวดงานเป็นเปอร์เซ็นต์หรือจำนวนเงิน', 'บันทึกวันส่งมอบจริง และงวดที่ใกล้ถึงกำหนด', 'ต่อยอดเป็นใบแจ้งหนี้ของงวดนั้น']) },
  ],
};
