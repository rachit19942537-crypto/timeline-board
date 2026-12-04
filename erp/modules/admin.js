// Settings module: users, company info, my PIN.
// REFERENCE MODULE — copy these patterns: pageHeader + dataTable + openForm, check `error` on every call,
// hide write actions by role, reload the list after each change, Thai messages, nothing lost on failure.
import {
  sb, user, can, h, toast, confirmBox, pageHeader, dataTable, openForm, loadingBox, statusBadge,
  authCall, session, company, lookup, fmt, dbError, ROLE_LABEL,
} from '../core.js';

const ROLE_BADGE = {
  admin: [ROLE_LABEL.admin, 'purple'],
  manager: [ROLE_LABEL.manager, 'blue'],
  staff: [ROLE_LABEL.staff, 'green'],
  viewer: [ROLE_LABEL.viewer, 'gray'],
};
const ROLE_OPTIONS = [
  { value: 'staff', label: 'พนักงาน — ดู เพิ่ม แก้ไข' },
  { value: 'manager', label: 'ผู้จัดการ — ดู เพิ่ม แก้ไข ลบ' },
  { value: 'viewer', label: 'ดูอย่างเดียว' },
  { value: 'admin', label: 'ผู้ดูแลระบบ — ทุกอย่าง รวมผู้ใช้และตั้งค่า' },
];
const PIN_HELP = 'ตัวเลข 4–8 หลัก';

/** erp-auth answers { ok:false, message } instead of throwing: turn that into an Error so openForm shows it. */
async function auth(body) {
  const res = await authCall(body);
  if (!res.ok) throw new Error(res.message || 'ทำรายการไม่สำเร็จ');
  return res;
}

/* ============================================================ users */
async function mountUsers(el) {
  const isAdmin = can('admin');
  pageHeader(el, {
    title: 'ผู้ใช้ระบบ',
    subtitle: isAdmin ? 'เพิ่มผู้ใช้ กำหนดสิทธิ์ ตั้ง PIN ใหม่ หรือปิดการใช้งาน' : 'รายชื่อผู้ใช้ของระบบ (แก้ไขได้เฉพาะผู้ดูแลระบบ)',
    actions: isAdmin ? [{ label: 'เพิ่มผู้ใช้', icon: '＋', primary: true, onClick: addUser }] : [],
  });

  const columns = [
    { key: 'name', label: 'ชื่อ', format: (v, r) => h('span', { class: 'nowrap' }, h('b', null, v), r.id === user().id ? h('span', { class: 'muted' }, '  (คุณ)') : null) },
    { key: 'role', label: 'สิทธิ์', format: (v) => statusBadge(v, ROLE_BADGE) },
    { key: 'active', label: 'สถานะ', format: (v) => statusBadge(v ? 'on' : 'off', { on: ['ใช้งาน', 'green'], off: ['ปิดการใช้งาน', 'red'] }) },
    { key: 'created_at', label: 'เพิ่มเมื่อ', format: (v) => fmt.date(v) },
  ];
  if (isAdmin) {
    columns.push({
      label: '', align: 'right', sortable: false,
      format: (_, r) => h('div', { class: 'row', style: 'justify-content:flex-end;flex-wrap:nowrap' },
        h('button', { class: 'btn small', type: 'button', onclick: () => editUser(r) }, 'แก้ไข'),
        h('button', { class: 'btn small', type: 'button', onclick: () => resetPin(r) }, 'ตั้ง PIN ใหม่')),
    });
  }
  const table = dataTable(el, {
    columns, rows: null, search: ['name'], empty: 'ยังไม่มีผู้ใช้',
    onRow: isAdmin ? editUser : null,
  });

  async function load() {
    const { data, error } = await sb.from('erp_users').select('id,name,role,active,created_at').order('created_at').limit(500);
    if (error) { table.update([]); toast(dbError(error), 'err'); return; }
    table.update(data || []);
  }
  async function changed(message) {
    lookup.clear('users');
    toast(message);
    await load();
  }

  async function addUser() {
    const saved = await openForm({
      title: 'เพิ่มผู้ใช้',
      submitText: 'เพิ่มผู้ใช้',
      values: { role: 'staff' },
      fields: [
        { key: 'name', label: 'ชื่อผู้ใช้', required: true, full: true, maxlength: 60, placeholder: 'ชื่อที่ใช้พิมพ์ตอนเข้าสู่ระบบ', help: 'แนะนำให้ใช้ชื่อสั้น ๆ ที่พิมพ์ง่าย เช่น ชื่อเล่น' },
        { key: 'pin', label: 'PIN เริ่มต้น', type: 'pin', required: true, help: PIN_HELP },
        { key: 'pin2', label: 'ยืนยัน PIN', type: 'pin', required: true, validate: (v, all) => (v !== all.pin ? 'PIN ทั้งสองช่องไม่ตรงกัน' : '') },
        { key: 'role', label: 'สิทธิ์', type: 'select', required: true, full: true, options: ROLE_OPTIONS },
      ],
      onSubmit: (v) => auth({ action: 'create_user', name: v.name, pin: v.pin, role: v.role }),
    });
    if (saved) await changed(`เพิ่มผู้ใช้ "${saved.name}" แล้ว แจ้งชื่อและ PIN ให้เจ้าตัวได้เลย`);
  }

  async function editUser(row) {
    const isMe = row.id === user().id;
    const saved = await openForm({
      title: `แก้ไขผู้ใช้: ${row.name}`,
      values: { name: row.name, role: row.role, active: row.active },
      fields: [
        { key: 'name', label: 'ชื่อผู้ใช้', required: true, full: true, maxlength: 60 },
        { key: 'role', label: 'สิทธิ์', type: 'select', required: true, full: true, options: ROLE_OPTIONS,
          help: isMe ? 'นี่คือบัญชีของคุณเอง: ถ้าลดสิทธิ์ คุณจะจัดการผู้ใช้ไม่ได้อีก' : '' },
        { key: 'active', label: 'เปิดใช้งานบัญชีนี้', type: 'checkbox', full: true, help: 'ปิดแล้วผู้ใช้นี้จะเข้าสู่ระบบไม่ได้ (ข้อมูลเดิมยังอยู่)' },
      ],
      async onSubmit(v) {
        if (isMe && (!v.active || v.role !== 'admin')) {
          const sure = await confirmBox('คุณกำลังลดสิทธิ์หรือปิดบัญชีของตัวเอง\nหลังบันทึกคุณจะแก้ไขผู้ใช้ไม่ได้อีก ต้องการทำต่อ?', { okText: 'ทำต่อ', danger: true });
          if (!sure) throw new Error('ยังไม่ได้บันทึก — ยกเลิกการเปลี่ยนสิทธิ์ของตัวเอง');
        }
        await auth({ action: 'update_user', user_id: row.id, name: v.name, role: v.role, active: v.active });
      },
    });
    if (!saved) return;
    if (isMe) {
      // my own name/role changed: refresh the session copy, or go back to login when I closed my own account
      const me = await session.refresh().catch(() => null);
      if (!me) { location.reload(); return; }
      window.dispatchEvent(new CustomEvent('erp:user-changed'));
      if (!can('admin')) { location.reload(); return; }
    }
    await changed(`บันทึกผู้ใช้ "${saved.name}" แล้ว`);
  }

  async function resetPin(row) {
    const saved = await openForm({
      title: `ตั้ง PIN ใหม่ให้: ${row.name}`,
      submitText: 'ตั้ง PIN ใหม่',
      fields: [
        { key: 'pin', label: 'PIN ใหม่', type: 'pin', required: true, help: PIN_HELP },
        { key: 'pin2', label: 'ยืนยัน PIN ใหม่', type: 'pin', required: true, validate: (v, all) => (v !== all.pin ? 'PIN ทั้งสองช่องไม่ตรงกัน' : '') },
      ],
      onSubmit: (v) => auth({ action: 'reset_pin', user_id: row.id, pin: v.pin }),
    });
    if (saved) toast(`ตั้ง PIN ใหม่ให้ "${row.name}" แล้ว (ปลดล็อกบัญชีให้ด้วย)`);
  }

  await load();
}

/* ============================================================ company */
async function mountCompany(el) {
  const canEdit = can('delete'); // admin + manager, same as the database rule for erp_company
  const head = h('div');
  const body = h('div');
  el.append(head, body);
  let row = null;

  function draw() {
    head.replaceChildren();
    pageHeader(head, {
      title: 'ข้อมูลบริษัท',
      subtitle: 'ใช้เป็นหัวกระดาษของเอกสารที่พิมพ์ และเป็นอัตรา VAT ตั้งต้นของเอกสารใหม่',
      actions: canEdit && row ? [{ label: 'แก้ไข', icon: '✎', primary: true, onClick: edit }] : [],
    });
    const line = (k, v, pre) => [h('dt', null, k), h('dd', pre ? { style: 'white-space:pre-line' } : null, v || h('span', { class: 'dim' }, '— ยังไม่ได้กรอก —'))];
    body.replaceChildren(h('div', { class: 'card' },
      h('dl', { class: 'kv', style: 'margin:0' },
        line('ชื่อบริษัท', row.name),
        line('ชื่อภาษาอังกฤษ', row.name_en),
        line('ที่อยู่', row.address, true),
        line('เลขประจำตัวผู้เสียภาษี', row.tax_id),
        line('โทรศัพท์', row.phone),
        line('อีเมล', row.email),
        line('อัตรา VAT ตั้งต้น', `${fmt.num(row.vat_rate, 2)} %`),
        line('แก้ไขล่าสุด', fmt.dateTime(row.updated_at)))),
      canEdit ? null : h('p', { class: 'muted', style: 'margin-top:12px' }, 'แก้ไขได้เฉพาะผู้ดูแลระบบและผู้จัดการ'));
  }

  async function load() {
    const box = loadingBox(body);
    company.clear();
    try {
      row = await company();
      draw();
    } catch (e) {
      box.remove();
      pageHeader(head, { title: 'ข้อมูลบริษัท' });
      body.replaceChildren(h('div', { class: 'card empty' }, h('div', { class: 'big' }, '⚠️'), h('div', { class: 't' }, 'โหลดข้อมูลบริษัทไม่สำเร็จ'), h('div', null, dbError(e)),
        h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { head.replaceChildren(); body.replaceChildren(); load(); } }, 'ลองใหม่'))));
    }
  }

  async function edit() {
    const saved = await openForm({
      title: 'แก้ไขข้อมูลบริษัท',
      values: row,
      fields: [
        { key: 'name', label: 'ชื่อบริษัท', required: true, full: true, maxlength: 200 },
        { key: 'name_en', label: 'ชื่อภาษาอังกฤษ', full: true, maxlength: 200 },
        { key: 'address', label: 'ที่อยู่', type: 'textarea', full: true },
        { key: 'tax_id', label: 'เลขประจำตัวผู้เสียภาษี', maxlength: 20, placeholder: '13 หลัก' },
        { key: 'phone', label: 'โทรศัพท์', maxlength: 60 },
        { key: 'email', label: 'อีเมล', maxlength: 120, validate: (v) => (v && !/^\S+@\S+\.\S+$/.test(v) ? 'รูปแบบอีเมลไม่ถูกต้อง' : '') },
        { key: 'vat_rate', label: 'อัตรา VAT ตั้งต้น (%)', type: 'number', required: true, min: 0, max: 100, step: '0.01' },
      ],
      async onSubmit(v) {
        const patch = { name: v.name, name_en: v.name_en, address: v.address, tax_id: v.tax_id, phone: v.phone, email: v.email, vat_rate: v.vat_rate };
        // .select() makes a blocked update visible: with row-level security a refused update returns no row and no error
        const { data, error } = await sb.from('erp_company').update(patch).eq('id', 1).select().maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('บันทึกไม่สำเร็จ: คุณไม่มีสิทธิ์แก้ไขข้อมูลบริษัท');
        row = data;
      },
    });
    if (!saved) return;
    company.clear();
    draw();
    toast('บันทึกข้อมูลบริษัทแล้ว');
  }

  await load();
}

/* ============================================================ my PIN */
function mountMyPin(el) {
  pageHeader(el, { title: 'เปลี่ยน PIN ของฉัน', subtitle: `บัญชี: ${user().name} · ${ROLE_LABEL[user().role] || user().role}` });

  const errBox = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const pinInput = (id, auto) => h('input', { id, type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 8, autocomplete: auto, placeholder: PIN_HELP });
  const oldPin = pinInput('pin-old', 'current-password');
  const newPin = pinInput('pin-new', 'new-password');
  const newPin2 = pinInput('pin-new2', 'new-password');
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'เปลี่ยน PIN');
  const field = (label, input) => h('div', { class: 'field' }, h('label', { for: input.id }, label), input);
  const fail = (msg, input) => { errBox.textContent = msg; errBox.hidden = false; input?.focus(); input?.select(); };
  let busy = false;

  const form = h('form', { novalidate: true, autocomplete: 'off', class: 'stack', onsubmit: async (ev) => {
    ev.preventDefault();
    if (busy) return;
    errBox.hidden = true;
    if (!oldPin.value) return fail('กรุณาใส่ PIN เดิม', oldPin);
    if (!/^[0-9]{4,8}$/.test(newPin.value)) return fail('PIN ใหม่ต้องเป็นตัวเลข 4–8 หลัก', newPin);
    if (newPin.value !== newPin2.value) return fail('PIN ใหม่ทั้งสองช่องไม่ตรงกัน', newPin2);
    if (newPin.value === oldPin.value) return fail('PIN ใหม่ต้องไม่ซ้ำกับ PIN เดิม', newPin);
    busy = true; btn.disabled = true;
    const res = await authCall({ action: 'change_pin', old_pin: oldPin.value, new_pin: newPin.value });
    busy = false; btn.disabled = false;
    if (!res.ok) return fail(res.message || 'เปลี่ยน PIN ไม่สำเร็จ', res.error === 'bad_pin' ? newPin : oldPin);
    form.reset();
    toast('เปลี่ยน PIN แล้ว ใช้ PIN ใหม่ในการเข้าสู่ระบบครั้งถัดไป');
    oldPin.focus();
  } }, errBox, field('PIN เดิม', oldPin), field('PIN ใหม่', newPin), field('ยืนยัน PIN ใหม่', newPin2), h('div', null, btn));

  el.append(h('div', { class: 'card', style: 'max-width:420px' }, form),
    h('p', { class: 'muted', style: 'margin-top:12px;max-width:420px' }, 'ถ้าลืม PIN เดิม ให้แจ้งผู้ดูแลระบบตั้ง PIN ใหม่ที่เมนู ผู้ใช้ระบบ'));
  oldPin.focus();
}

export default {
  id: 'admin',
  title: 'ตั้งค่า',
  icon: '⚙️',
  order: 90,
  pages: [
    { id: 'users', title: 'ผู้ใช้ระบบ', mount: mountUsers },
    { id: 'company', title: 'ข้อมูลบริษัท', mount: mountCompany },
    { id: 'pin', title: 'เปลี่ยน PIN ของฉัน', mount: mountMyPin },
  ],
};
