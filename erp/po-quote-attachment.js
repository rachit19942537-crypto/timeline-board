import { h } from './core.js';
import { quoteFileError, uploadQuotation } from './ai-extract.js';
import { quoteFile } from './po-quote-file.js';

export function quoteLink(row, label = '📎 ใบเสนอราคา') {
  const file = quoteFile(row);
  return file && h('a', { href: file.url, title: file.name, target: '_blank', rel: 'noopener noreferrer',
    onclick: e => e.stopPropagation(), onkeydown: e => e.stopPropagation() }, label);
}

export function attachmentEditor(draft, markDirty, upload = uploadQuotation) {
  const input = h('input', { type: 'file', hidden: true, accept: 'image/*,application/pdf,.pdf' });
  const pick = h('button', { type: 'button', class: 'btn primary', onclick: () => input.click() });
  const remove = h('button', { type: 'button', class: 'btn', onclick: () => choose(null) }, 'เอาออก');
  const shown = h('div', { class: 'qpo-group' });
  const status = h('p', { class: 'qpo-hint', role: 'status' });
  const box = h('div', { class: 'qpo-attachment' }, shown, h('div', { class: 'qpo-group' }, pick, remove, input),
    h('small', { class: 'qpo-hint' }, 'ลาก PDF หรือรูปภาพมาวางได้ (สูงสุด 6 MB) · เมื่อเอาออก ไฟล์ต้นฉบับยังอยู่ในพื้นที่จัดเก็บ'), status);
  let pending = null;
  function draw() {
    const file = draft.file;
    shown.replaceChildren();
    if (file) shown.append(h('strong', null, file.name), quoteLink({quote_file_url:file.url, quote_file_name:file.name}, 'เปิดดู'));
    pick.textContent = file ? 'เปลี่ยนไฟล์' : 'แนบไฟล์';
    remove.hidden = !file;
  }
  function choose(file) {
    draft.choose(file);
    markDirty();
    draw();
    status.textContent = 'การเปลี่ยนแปลงจะมีผลเมื่อบันทึก';
  }
  function fail() {
    draft.uploadFailed();
    status.textContent = 'แนบไฟล์ไม่สำเร็จ ลองอีกครั้งหรือบันทึกใบสั่งซื้อได้';
  }
  function run(picked, action) {
    if (pending) return pending;
    const problem = quoteFileError(picked);
    if (problem) { status.textContent = problem; return; }
    if (draft.file && !window.confirm('ต้องการแทนที่ไฟล์ใบเสนอราคาเดิมหรือไม่?')) return;
    pick.disabled = remove.disabled = true;
    pending = Promise.resolve().then(() => action(picked)).finally(() => {
      pending = null;
      pick.disabled = remove.disabled = false;
    });
    return pending;
  }
  function attach(file) {
    return run(file, async picked => {
      status.textContent = 'กำลังแนบไฟล์…';
      try { choose(await upload(picked)); } catch { fail(); }
    });
  }
  input.onchange = () => {
    const file = input.files[0];
    input.value = '';
    if (file) attach(file);
  };
  box.ondragover = event => { event.preventDefault(); box.classList.add('qpo-drop'); };
  box.ondragleave = event => { if (!box.contains(event.relatedTarget)) box.classList.remove('qpo-drop'); };
  box.ondrop = event => {
    event.preventDefault();
    box.classList.remove('qpo-drop');
    const file = event.dataTransfer.files[0];
    if (file) attach(file);
  };
  draw();
  return { box, run, choose, fail, draft, wait: () => pending };
}
