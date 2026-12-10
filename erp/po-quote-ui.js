// Button, drop target, and review for "read a supplier quotation into the purchase-order form".
// Filling never saves the order. Text from the document is written with text nodes only.

import { h, openModal } from './core.js';
import { extractQuotation, quoteFileError, uploadQuotation } from './ai-extract.js';
import { planQuoteFill, rowsHaveContent } from './po-quote-map.js';

function askMode() {
  return new Promise((resolve) => {
    const done = (value) => {
      dialog.close();
      resolve(value);
    };
    const dialog = openModal({
      title: 'รายการเดิมในใบ',
      size: 'narrow',
      onRequestClose: () => done('cancel'),
    });
    dialog.body.append(h('p', null, 'ใบนี้มีรายการอยู่แล้ว จะให้ข้อมูลจากใบเสนอราคาทำอย่างไร'));
    const replace = h('button', { class: 'btn primary', type: 'button', onclick: () => done('replace') }, 'แทนที่รายการเดิม');
    dialog.foot.append(
      h('button', { class: 'btn', type: 'button', onclick: () => done('cancel') }, 'ยกเลิก'),
      h('button', { class: 'btn', type: 'button', onclick: () => done('append') }, 'เพิ่มต่อท้าย'),
      replace,
    );
    replace.focus();
  });
}

function httpsLink(info) {
  if (!info || typeof info.url !== 'string' || !info.url.startsWith('https://')) return null;
  const name = String(info.name || 'ใบเสนอราคา').slice(0, 240);
  return h('p', null, 'ไฟล์ที่แนบไว้: ', h('a', { href: info.url, target: '_blank', rel: 'noopener noreferrer' }, name));
}

function renderSummary(host, plan, formTotal, money) {
  const show = (value, code) => (typeof money === 'function' ? money(value, code || 'THB') : String(value));
  const nodes = [
    h('p', null, 'ผู้ขายจากเอกสาร: ' + (plan.supplierName || '—')),
    h('p', null, 'รายการที่กรอก: ' + plan.lines.length + ' รายการ' + (plan.lines.some((line) => line.review.length) ? ' · มีรายการที่ต้องตรวจ' : '')),
  ];
  if (plan.shipping != null) nodes.push(h('p', null, 'ค่าขนส่งจากเอกสาร: ' + show(plan.shipping, plan.applyCurrency)));
  if (plan.grandTotal != null) {
    const diff = formTotal != null && Math.round(Number(formTotal) * 100) !== Math.round(Number(plan.grandTotal) * 100);
    nodes.push(h('p', { class: diff ? 'qpo-ai-diff' : '', role: 'status' },
      'ยอดทั้งใบในเอกสาร ' + show(plan.grandTotal, plan.applyCurrency || plan.currency.code)
      + (formTotal == null ? '' : ' · ยอดในฟอร์ม ' + show(formTotal, plan.applyCurrency))
      + (diff ? ' · ไม่เท่ากัน' : ' · ตรงกัน')));
  }
  for (const note of plan.notes) nodes.push(h('p', null, note));
  if (plan.unmapped.length) nodes.push(h('p', null, 'ยังจับคู่ไม่ได้: ' + plan.unmapped.join(', ')));
  host.replaceChildren(...nodes);
}

/**
 * api: { canWrite, formType(), vendors(), rows(), snapshot(), restore(snap), apply(plan, mode),
 *        clearMarks(), formTotal(), money(n, code), markDirty(), attachDrop(handler) }
 * Returns null when the role cannot edit a purchase order.
 */
export function poQuoteAssist(api) {
  if (!api?.canWrite) return null;
  const status = h('p', { class: 'qpo-hint', role: 'status' });
  const summary = h('div', { class: 'qpo-ai-note' });
  const file = h('input', {
    type: 'file',
    accept: 'image/*,application/pdf,.pdf,.png,.jpg,.jpeg,.webp,.gif',
    hidden: true,
    tabindex: '-1',
    'aria-hidden': 'true',
  });
  let working = false;
  let ctrl = null;
  const label = '🤖 แนบใบเสนอราคาผู้ขาย ให้ AI กรอก';
  const button = h('button', { type: 'button', class: 'btn qpo-btn primary', 'aria-label': 'แนบใบเสนอราคาผู้ขาย ให้ AI กรอก' }, label);
  const cancel = h('button', { type: 'button', class: 'btn qpo-btn', hidden: true }, 'ยกเลิก');
  const undo = h('button', { type: 'button', class: 'btn qpo-btn', hidden: true }, 'คืนค่าก่อน AI กรอก');
  const confirm = h('button', { type: 'button', class: 'btn qpo-btn', hidden: true }, 'ตรวจแล้ว');

  function setBusy(on) {
    button.disabled = on;
    button.textContent = on ? 'AI กำลังอ่านเอกสาร…' : label;
    cancel.hidden = !on;
  }

  async function runFile(picked) {
    if (working) return;
    const problem = quoteFileError(picked);
    if (problem) {
      status.textContent = problem;
      return;
    }
    working = true;
    setBusy(true);
    ctrl = new AbortController();
    status.textContent = 'AI กำลังอ่านเอกสาร…';
    let fields;
    try {
      try {
        fields = await extractQuotation(picked, { signal: ctrl.signal });
      } catch (error) {
        status.textContent = error?.message || 'อ่านเอกสารไม่สำเร็จ';
        return;
      }
      const plan = planQuoteFill({ fields, formType: api.formType(), vendors: api.vendors() });
      setBusy(false);
      ctrl = null;
      let mode = 'replace';
      if (rowsHaveContent(api.rows()) && plan.lines.length) {
        mode = await askMode();
        if (mode === 'cancel') {
          status.textContent = 'ยกเลิกแล้ว ไม่ได้แก้รายการ';
          return;
        }
      } else if (!plan.lines.length) mode = 'keep';
      const snap = api.snapshot();
      api.apply(plan, mode);
      undo.hidden = false;
      confirm.hidden = false;
      let attached = null;
      try {
        attached = await uploadQuotation(picked);
        if (typeof api.rememberFile === 'function') api.rememberFile(attached);
      } catch (error) {
        if (typeof api.rememberFile === 'function') api.rememberFile(null);
        attached = { failed: error?.message || 'แนบไฟล์ไม่สำเร็จ' };
      }
      undo.onclick = () => {
        api.restore(snap);
        if (typeof api.rememberFile === 'function') api.rememberFile(null);
        summary.replaceChildren();
        undo.hidden = true;
        confirm.hidden = true;
        status.textContent = 'คืนค่าก่อน AI กรอกแล้ว';
      };
      confirm.onclick = () => {
        api.clearMarks();
        confirm.hidden = true;
        status.textContent = 'ตรวจแล้ว ช่องที่กรอกยังแก้ได้';
      };
      renderSummary(summary, plan, api.formTotal(), api.money);
      if (attached?.url) summary.append(h('p', null, 'ไฟล์จะถูกเก็บเมื่อบันทึกใบ'));
      status.textContent = attached?.failed
        ? 'กรอกจากเอกสารแล้ว แต่แนบไฟล์ไม่สำเร็จ: ' + attached.failed
        : 'กรอกจากเอกสารแล้ว โปรดตรวจก่อนบันทึก ระบบยังไม่บันทึกใบให้เอง';
      api.markDirty();
    } finally {
      working = false;
      button.disabled = false;
    }
  }

  button.addEventListener('click', () => {
    if (!working) file.click();
  });
  file.addEventListener('change', () => {
    const picked = file.files && file.files[0];
    file.value = '';
    if (picked) runFile(picked);
  });
  cancel.addEventListener('click', () => ctrl?.abort());
  if (typeof api.attachDrop === 'function') api.attachDrop((picked) => runFile(picked));

  return h(
    'section',
    { class: 'card pad-0 qpo-panel qpo-ai-card' },
    h('header', { class: 'card-head' }, h('h3', null, 'ใบเสนอราคาผู้ขาย')),
    h(
      'div',
      { class: 'card-body qpo-pad' },
      h('div', { class: 'qpo-ai-bar' }, button, cancel, undo, confirm, file),
      status,
      summary,
      httpsLink(typeof api.existingFile === 'function' ? api.existingFile() : null),
      h('p', { class: 'qpo-hint' }, 'ลากไฟล์รูปหรือ PDF มาวางบนฟอร์มได้'),
    ),
  );
}
