// Settings module: users, company info, my PIN.
// REFERENCE MODULE — copy these patterns: pageHeader + dataTable + openForm, check `error` on every call,
// hide write actions by role, reload the list after each change, Thai messages, nothing lost on failure.
import { menuCatalog, menuItemEnabled, roleCan, routeAllowed } from '../nav.js';
import { manageLink } from './module-layout.js';
import { mountDocTypes } from './project-drive-view.js';
import {
  icon, sb, user, can, h, toast, confirmBox, pageHeader, dataTable, openForm, loadingBox, statusBadge,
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
  el.classList.add('module-users');
  const isAdmin = can('admin');
  const menus = menuCatalog();
  let users = [];
  pageHeader(el, {
    title: 'ผู้ใช้ระบบ',
    subtitle: isAdmin ? 'เลือกสิทธิ์เมนูได้รายบัญชีจากปุ่ม ตั้งสิทธิ์เมนู' : 'ดูชื่อผู้ใช้ สิทธิ์ และสถานะบัญชี',
    actions: isAdmin ? [{ label: 'เพิ่มผู้ใช้', icon: 'plus', primary: true, onClick: addUser }] : [],
  });

  const columns = [
    { key: 'name', label: 'ชื่อ', format: (v, r) => h('span', { class: 'nowrap' }, h('b', null, v), r.id === user().id ? h('span', { class: 'muted' }, '  (คุณ)') : null) },
    { key: 'role', label: 'สิทธิ์', format: (v) => statusBadge(v, ROLE_BADGE) },
    { key: 'active', label: 'สถานะ', format: (v) => statusBadge(v ? 'on' : 'off', { on: ['ใช้งาน', 'green'], off: ['ปิดการใช้งาน', 'red'] }) },
    { key: 'created_at', label: 'เพิ่มเมื่อ', format: (v) => fmt.date(v) },
  ];
  if (isAdmin) {
    columns.push({
      key: 'menu_groups', label: 'เมนูที่เห็นได้', sortable: false, format: (_, row) => menuSummary(row),
    });
    columns.push({
      label: 'จัดการ', align: 'right', sortable: false,
      format: (_, r) => h('div', { class: 'row', style: 'justify-content:flex-end' },
        h('button', { class: 'btn small', type: 'button', onclick: () => editUser(r) }, 'แก้ไข'),
        r.role !== 'admin' ? h('button', { class: 'btn small', type: 'button', onclick: () => editMenus(r), 'aria-label': 'ตั้งสิทธิ์เมนูของ ' + r.name }, 'ตั้งสิทธิ์เมนู') : null,
        h('button', { class: 'btn small', type: 'button', onclick: () => resetPin(r) }, 'ตั้ง PIN ใหม่')),
    });
  }
  const table = dataTable(el, {
    columns, rows: null, search: ['name'], empty: 'ยังไม่มีผู้ใช้',
    onRow: isAdmin ? editUser : null,
  });

  async function load() {
    const columns = 'id,name,role,active,created_at';
    const query = (fields) => sb.from('erp_users').select(fields).order('created_at').limit(500);
    let { data, error } = await query(isAdmin ? columns + ',menu_groups,menu_hidden' : columns);
    if (isAdmin && error?.code === '42703' && error.message?.includes('menu_hidden')) {
      ({ data, error } = await query(columns + ',menu_groups'));
    }
    users = error ? [] : data || [];
    table.update(users);
    if (error) toast(dbError(error), 'err');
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

  const unrestricted = (row) => row.role === 'admin' || (row.menu_groups == null && !row.menu_hidden?.length);

  function menuSummary(row) {
    if (unrestricted(row)) return 'ทุกเมนูตามบทบาท';
    const visible = menus.map(({ label, items }) => {
      const available = items.filter(({ need }) => !need || roleCan(row, need));
      return { label, shown: available.filter(({ route }) => routeAllowed(row, route)), total: available.length };
    }).filter(({ shown }) => shown.length > 0);
    if (!visible.length) return 'ยังไม่ได้เปิดเมนู';
    return h('div', { class: 'menu-permission-summary' },
      visible.map(({ label, shown, total }) => h('span', {
        class: 'badge gray', title: shown.map((item) => item.label).join(' · '),
      }, label + (shown.length < total ? ` ${shown.length}/${total}` : ''))));
  }

  async function editMenus(row) {
    if (!isAdmin || row.role === 'admin') return;
    let source = row;
    let previous = null;
    let readSelection;
    const children = new Map();
    const parents = new Map();
    const saved = await openForm({
      title: 'ตั้งสิทธิ์เมนู · ' + row.name,
      wide: true,
      extra(host, api) {
        const all = h('input', { type: 'checkbox', role: 'switch', checked: unrestricted(row) });
        const accounts = users.filter((u) => u.id !== row.id);
        const copy = h('select', { class: 'input', 'aria-label': 'เลือกบัญชีต้นแบบ' },
          h('option', { value: '' }, 'เลือกบัญชีต้นแบบ…'),
          accounts.map((u) => h('option', { value: u.id }, u.name)));
        const copyButton = h('button', { class: 'btn', type: 'button', disabled: true, onclick: () => {
          source = accounts.find((u) => u.id === copy.value);
          previous = null;
          all.checked = unrestricted(source);
          setTicks(source);
          update();
          copied.textContent = 'คัดลอกเมนูจาก ' + source.name + ' แล้ว';
          api.markDirty();
        } }, 'คัดลอกสิทธิ์เมนู');
        const copied = h('div', { class: 'dim', role: 'status' });
        copy.addEventListener('change', () => { copyButton.disabled = !copy.value; copied.textContent = ''; });
        const tree = h('div', { class: 'menu-permission-tree' });
        const counter = h('div', { class: 'note', 'aria-live': 'polite' });
        function update() {
          let selected = 0;
          for (const { key, items } of menus) {
            const checked = items.filter(({ route }) => children.get(route).checked).length;
            const parent = parents.get(key);
            parent.checked = checked === items.length;
            parent.indeterminate = checked > 0 && checked < items.length;
            parent.disabled = all.checked;
            for (const item of items) {
              const input = children.get(item.route);
              input.disabled = all.checked;
              if (input.checked && (!item.need || roleCan(row, item.need))) selected++;
            }
          }
          counter.textContent = `เปิดได้ ${selected} เมนูตามบทบาท ${ROLE_LABEL[row.role] || row.role}`;
        }
        function setTicks(profile) {
          for (const [route, input] of children) input.checked = menuItemEnabled(profile, route);
        }
        for (const { key, label, items } of menus) {
          const parent = h('input', { type: 'checkbox', onchange: () => {
            for (const { route } of items) children.get(route).checked = parent.checked;
            update();
          } });
          parents.set(key, parent);
          const grouped = items.length > 1;
          const field = h('fieldset', { class: 'menu-permission-group' },
            h('legend', null, h('label', { class: 'menu-permission-tick' }, parent, label)));
          for (const item of items) {
            const input = grouped ? h('input', { type: 'checkbox', onchange: update }) : parent;
            children.set(item.route, input);
            if (grouped) field.append(h('label', { class: 'menu-permission-tick child' }, input,
              h('span', null, item.label, item.need && !roleCan(row, item.need) ?
                h('small', { class: 'dim' }, 'ต้องมีบทบาทที่อนุญาต') : null)));
          }
          tree.append(field);
        }
        all.addEventListener('change', () => {
          if (all.checked) {
            previous = new Set([...children].filter(([, input]) => input.checked).map(([route]) => route));
            setTicks({ role: 'admin' });
          } else if (previous) {
            for (const [route, input] of children) input.checked = previous.has(route);
          }
          update();
        });
        // Changing the dropdown alone does not change any permission.
        copy.addEventListener('input', (ev) => ev.stopPropagation());
        copy.addEventListener('change', (ev) => ev.stopPropagation());
        setTicks(row);
        update();
        host.append(
          h('p', { class: 'dim' }, 'เลือกเมนูหลักเพื่อเลือกเมนูย่อยทั้งหมด สิทธิ์ทำรายการเป็นไปตามบทบาทของบัญชี'),
          h('div', { class: 'menu-permission-toolbar' },
            h('label', { class: 'menu-permission-tick' }, all, 'เห็นทุกเมนู'),
            h('div', { class: 'row menu-permission-copy' }, copy, copyButton)),
          copied, counter, tree);
        readSelection = () => {
          if (all.checked) return { p_groups: null, p_hidden: null };
          const p_groups = menus.filter(({ items }) => items.some(({ route }) => children.get(route).checked)).map(({ key }) => key);
          const p_hidden = [...children].filter(([, input]) => !input.checked).map(([route]) => route);
          // Keep preferences for routes/groups that may be shipped on a different version of the app.
          for (const key of source.menu_groups || []) if (!parents.has(key)) p_groups.push(key);
          for (const route of source.menu_hidden || []) if (!children.has(route)) p_hidden.push(route);
          return { p_groups: menus.every(({ key }) => p_groups.includes(key)) ? null : p_groups, p_hidden };
        };
      },
      async onSubmit() {
        const { error } = await sb.rpc('erp_set_user_menu_items', { p_user: row.id, ...readSelection() });
        if (error?.code === 'PGRST202') throw new Error('ฐานข้อมูลยังไม่รองรับการตั้งสิทธิ์รายเมนู กรุณาแจ้งผู้ดูแลระบบ');
        if (error) throw new Error(dbError(error));
      },
    });
    if (saved) await changed('บันทึกเมนูของ ' + row.name + ' แล้ว');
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
      title: 'บริษัท',
      subtitle: 'ใช้เป็นหัวกระดาษของเอกสารที่พิมพ์ และเป็นอัตรา VAT ตั้งต้นของเอกสารใหม่',
      actions: canEdit && row ? [{ label: 'แก้ไข', icon: 'edit', primary: true, onClick: edit }] : [],
    });
    head.append(manageLink('quotation/company', 'จัดการบริษัทและแบบฟอร์มเอกสาร'));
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
        line('แก้ไขล่าสุด', fmt.dateTime(row.updated_at)))));
    // append, not a null argument to replaceChildren: the DOM would print the word "null"
    if (!canEdit) body.append(h('p', { class: 'muted', style: 'margin-top:12px' }, 'แก้ไขได้เฉพาะผู้ดูแลระบบและผู้จัดการ'));
  }

  async function load() {
    // Title first, so the card does not jump down when the data arrives.
    if (!head.firstChild) {
      pageHeader(head, { title: 'บริษัท', subtitle: 'ใช้เป็นหัวกระดาษของเอกสารที่พิมพ์ และเป็นอัตรา VAT ตั้งต้นของเอกสารใหม่' });
      head.append(manageLink('quotation/company', 'จัดการบริษัทและแบบฟอร์มเอกสาร'));
    }
    const box = loadingBox(body);
    company.clear();
    try {
      row = await company();
      draw();
    } catch (e) {
      box.remove();
      head.replaceChildren();
      pageHeader(head, { title: 'บริษัท' });
      body.replaceChildren(h('div', { class: 'card empty' }, h('div', { class: 'big' }, icon('alert')), h('div', { class: 't' }, 'โหลดข้อมูลบริษัทไม่สำเร็จ'), h('div', null, dbError(e)),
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
  pageHeader(el, { title: 'เปลี่ยน PIN', subtitle: `บัญชี: ${user().name} · ${ROLE_LABEL[user().role] || user().role}` });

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

/* ============================================================ data backup (admin only) */
// Business tables available to the admin. Credentials and internal import/numbering tables stay server-side.
const BACKUP_TABLES = [
  ['erp_customers', 'ลูกค้า'],
  ['erp_suppliers', 'ผู้ขาย'],
  ['erp_products', 'สินค้าและบริการ'],
  ['erp_quotations', 'ใบเสนอราคา'],
  ['erp_quotation_requests', 'คำขอใบเสนอราคา'],
  ['erp_quotation_archives', 'ทะเบียนไฟล์เอกสารเก่า'],
  ['erp_quotation_legacy_rows', 'รายการใบเสนอราคาเดิม', 'source_row'],
  ['erp_company_counters', 'เลขรันตามบริษัทและปี', 'company_id'],
  ['erp_guarantees', 'ทะเบียนหนังสือค้ำประกัน'],
  ['erp_guarantee_limits', 'วงเงินหนังสือค้ำประกัน'],
  ['erp_cost_reports', 'ประวัติการคิดต้นทุน'],
  ['erp_quotation_items', 'รายการในใบเสนอราคา'],
  ['erp_projects', 'โครงการ'],
  ['erp_milestones', 'งวดงาน'],
  ['erp_doc_types', 'หมวดเอกสาร'],
  ['erp_files', 'ไฟล์เอกสารแนบ'],
  ['erp_purchase_orders', 'ใบสั่งซื้อ'],
  ['erp_po_items', 'รายการในใบสั่งซื้อ'],
  ['erp_shipments', 'การขนส่งนำเข้า'],
  ['erp_invoices', 'ใบแจ้งหนี้'],
  ['erp_invoice_items', 'รายการในใบแจ้งหนี้'],
  ['erp_receipts', 'รับชำระเงิน'],
  ['erp_expenses', 'ค่าใช้จ่าย'],
  ['erp_company', 'ข้อมูลบริษัท'],
  ['erp_users', 'ผู้ใช้ระบบ'],
  ['tasks', 'งานใน Timeline'],
  ['categories', 'หมวดงานใน Timeline'],
].map(([name, label, key = 'id']) => ({ name, label, key }));
const BACKUP_PAGE = 1000;

// Continue from the last primary key, including a composite key for yearly issuer counters.
async function readWholeTable({ name, key }, onProgress) {
  const rows = [];
  const counters = name === 'erp_company_counters';
  let last = null;
  for (;;) {
    let q = sb.from(name).select('*').order(key).limit(BACKUP_PAGE);
    if (counters) {
      q = q.order('kind').order('yy');
      if (last) {
        const { company_id, kind, yy } = last; // constrained integer, kind enum and two digits
        q = q.or(`company_id.gt.${company_id},and(company_id.eq.${company_id},kind.gt.${kind}),and(company_id.eq.${company_id},kind.eq.${kind},yy.gt.${yy})`);
      }
    } else if (last) q = q.gt(key, last[key]);
    const { data, error } = await q;
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง');
    if (!data.length) return rows;
    const next = data[data.length - 1];
    if (next[key] == null || (last && next[key] === last[key] && (!counters || next.kind === last.kind && next.yy === last.yy))) {
      throw new Error('อ่านข้อมูลต่อเนื่องไม่ได้');
    }
    for (const r of data) rows.push(r);
    last = next;
    if (onProgress) onProgress(rows.length);
  }
}

/** One CSV field: nested values as JSON text; quoted when it holds a comma, quote, line break or outer space. */
function csvCell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  const quote = /[",\r\n]|^\s|\s$/.test(s);
  // Spreadsheet importers may trim leading whitespace before recognizing a formula.
  if (/^[\t\r\n]/.test(s) || /^[=+@-]/.test(s.trimStart())) s = "'" + s;
  return quote ? '"' + s.replace(/"/g, '""') + '"' : s;
}
/** Rows → CSV text for Excel: UTF-8 with BOM (Thai shows correctly), CRLF lines, columns = every key seen, in first-seen order. */
function toCsv(rows) {
  const cols = [];
  const seen = new Set();
  for (const r of rows) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); cols.push(k); }
  const lines = [cols.map(csvCell).join(',')];
  for (const r of rows) lines.push(cols.map((k) => csvCell(r[k])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/** 'YYYY-MM-DD-HHmm' in Thailand time, for file names. */
function fileStamp(d = new Date()) {
  const s = new Date(d.getTime() + 7 * 3600 * 1000).toISOString();
  return `${s.slice(0, 10)}-${s.slice(11, 13)}${s.slice(14, 16)}`;
}
function saveFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name, style: 'display:none' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function mountBackup(el) {
  if (!can('admin')) {   // the page is hidden from other roles (visible()); this is a second lock
    el.append(h('div', { class: 'card empty' }, h('div', { class: 'big' }, icon('lock')), h('div', { class: 't' }, 'คุณไม่มีสิทธิ์เปิดหน้านี้'), h('div', null, 'หน้าสำรองข้อมูลใช้ได้เฉพาะผู้ดูแลระบบ')));
    return undefined;
  }
  let alive = true, busy = false;
  const head = pageHeader(el, {
    title: 'สำรองข้อมูล',
    subtitle: 'ดาวน์โหลดข้อมูลจากตารางที่แสดงเพื่อเก็บสำเนาไว้',
    actions: [{ label: 'ดาวน์โหลดสำรองทั้งหมด (.json)', icon: 'download', primary: true, onClick: backupAll }],
  });
  const allBtn = head.querySelector('.actions .btn');

  const status = h('div', { class: 'alert info', role: 'status', 'aria-live': 'polite', hidden: true });
  const setStatus = (kind, text) => {
    status.hidden = !text;
    status.className = 'alert ' + (kind === 'ok' || kind === 'err' ? kind : 'info');
    const marker = kind === 'busy' ? h('span', { class: 'spinner' }) : icon(kind === 'err' ? 'alert' : kind === 'ok' ? 'check' : 'info');
    status.replaceChildren(marker, text || '');
  };
  el.append(
    h('div', { class: 'card', style: 'margin-bottom:14px' },
      h('ul', { style: 'margin:0;padding-left:20px;line-height:1.9' },
        h('li', null, 'ดาวน์โหลดสำเนาข้อมูลเป็นประจำ และก่อนแก้ไขข้อมูลจำนวนมาก'),
        h('li', null, 'ไฟล์สำรองมีข้อมูลลูกค้าและการเงินทั้งหมดของบริษัท ', h('b', null, 'ควรเก็บไว้ในที่ปลอดภัย'), ' (เช่น ไดรฟ์ของบริษัท และสำเนาอีกชุดนอกเครื่องนี้) และไม่ส่งต่อให้ผู้ไม่เกี่ยวข้อง'),
        h('li', null, 'ไฟล์ .json รวมตารางที่แสดงด้านล่าง ปุ่ม CSV ใช้เปิดดูทีละตารางใน Excel'),
        h('li', null, 'ไฟล์ลายเซ็น ตราประทับ และเอกสารแนบเก็บแยกต่างหาก ในไฟล์นี้มีเพียงตำแหน่งที่เก็บไฟล์ ผู้ดูแลระบบต้องสำรองตัวไฟล์แยกด้วย'),
        h('li', null, 'การกู้คืนข้อมูลจากไฟล์สำรองต้องให้ผู้ดูแลระบบฝ่ายเทคนิค (ผู้พัฒนาระบบ) เป็นผู้ดำเนินการ หน้านี้ไม่มีการนำข้อมูลกลับเข้าระบบ'))),
    status);

  // count: undefined = still counting, number = rows; error: Thai message when the table could not be read
  const rows = BACKUP_TABLES.map((t) => ({ ...t, count: undefined, error: null }));
  const csvBtns = new Map();
  const setBusy = (on) => {
    busy = on;
    allBtn.disabled = on;
    for (const b of csvBtns.values()) b.disabled = on;
  };
  const table = dataTable(el, {
    pageSize: 50,
    columns: [
      { key: 'label', label: 'ข้อมูล', format: (v, r) => h('div', null, h('div', null, h('b', null, v)), h('div', { class: 'mono dim' }, r.name)) },
      { key: 'count', label: 'จำนวนแถว', align: 'right', format: (v, r) => (r.error
        ? h('span', { class: 'badge red', title: r.error }, 'อ่านไม่ได้')
        : v === undefined ? h('span', { class: 'spinner', style: 'width:14px;height:14px' }) : fmt.num(v)) },
      { label: '', align: 'right', sortable: false, format: (_, r) => {
        const b = h('button', { class: 'btn small', type: 'button', disabled: busy, title: `ดาวน์โหลด ${r.label} เป็นไฟล์ CSV`, onclick: () => exportCsv(r) }, 'CSV');
        csvBtns.set(r.name, b);
        return b;
      } },
    ],
    rows,
  });
  const totalEl = h('p', { class: 'muted', style: 'margin-top:10px' });
  el.append(totalEl);

  const redraw = () => {
    csvBtns.clear();
    table.update(rows);
    const known = rows.filter((r) => typeof r.count === 'number');
    const failed = rows.filter((r) => r.error).length;
    totalEl.textContent = known.length === rows.length
      ? `รวม ${fmt.num(known.reduce((s, r) => s + r.count, 0))} แถว ใน ${rows.length} ตาราง`
      : failed ? `นับจำนวนแถวไม่ได้ ${failed} ตาราง (ชี้ที่คำว่า "อ่านไม่ได้" เพื่อดูสาเหตุ)` : '';
  };

  async function loadCounts() {
    await Promise.all(rows.map(async (r) => {
      r.count = undefined; r.error = null;
      try {
        // a normal read of one id, not a HEAD request: HEAD answers carry no error text, and a missing table would count as 0
        const { count, error } = await sb.from(r.name).select(r.key, { count: 'exact' }).limit(1);
        if (error) throw error;
        if (typeof count !== 'number') throw new Error('นับจำนวนแถวไม่ได้');
        r.count = count;
      } catch (e) {
        console.warn('backup count ' + r.name, e);
        r.error = dbError(e);
      }
    }));
    if (alive) redraw();
  }

  const failText = (t, e) => `อ่านข้อมูล "${t.label}" (${t.name}) ไม่สำเร็จ: ${dbError(e)}`;

  async function backupAll() {
    if (busy) return;
    setBusy(true);
    const createdAt = new Date();
    const tables = {};
    let total = 0;
    for (let i = 0; i < rows.length; i++) {
      const t = rows[i];
      const progress = (n) => setStatus('busy', `กำลังอ่านข้อมูล ${i + 1}/${rows.length}: ${t.label} … ${fmt.num(n)} แถว (รวมแล้ว ${fmt.num(total + n)} แถว)`);
      progress(0);
      try {
        tables[t.name] = await readWholeTable(t, (n) => { if (alive) progress(n); });
      } catch (e) {
        console.warn('backup ' + t.name, e);
        if (!alive) return;
        // stop here: a file with a table missing would look like a complete backup
        t.error = dbError(e);
        setBusy(false);
        redraw();
        setStatus('err', `สำรองข้อมูลไม่สำเร็จ และยังไม่มีไฟล์ถูกบันทึก — ${failText(t, e)} กรุณาลองใหม่อีกครั้ง`);
        toast(`สำรองข้อมูลไม่สำเร็จ: อ่าน "${t.label}" ไม่ได้ (ไม่มีไฟล์ถูกบันทึก)`, 'err');
        return;
      }
      if (!alive) return;   // left the page: drop it, nothing was saved
      t.count = tables[t.name].length; t.error = null;
      total += t.count;
    }
    const fileName = `erp-backup-${fileStamp(createdAt)}.json`;
    try {
      saveFile(fileName, JSON.stringify({ created_at: createdAt.toISOString(), tables }), 'application/json');
    } catch (e) {
      console.warn('backup save', e);
      setBusy(false);
      redraw();
      setStatus('err', 'อ่านข้อมูลครบแล้ว แต่บันทึกไฟล์ลงเครื่องไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      toast('บันทึกไฟล์สำรองไม่สำเร็จ', 'err');
      return;
    }
    setBusy(false);
    redraw();
    setStatus('ok', `สำรองข้อมูลครบ ${rows.length} ตาราง รวม ${fmt.num(total)} แถว เมื่อ ${fmt.dateTime(createdAt)} — ไฟล์ ${fileName} อยู่ในโฟลเดอร์ดาวน์โหลดของเครื่องนี้ อย่าลืมย้ายไปเก็บในที่ปลอดภัย`);
    toast('ดาวน์โหลดไฟล์สำรองแล้ว');
  }

  async function exportCsv(t) {
    if (busy) return;
    setBusy(true);
    const progress = (n) => setStatus('busy', `กำลังอ่านข้อมูล ${t.label} … ${fmt.num(n)} แถว`);
    progress(0);
    let data;
    try {
      data = await readWholeTable(t, (n) => { if (alive) progress(n); });
    } catch (e) {
      console.warn('csv ' + t.name, e);
      if (!alive) return;
      t.error = dbError(e);
      setBusy(false);
      redraw();
      setStatus('err', `ยังไม่มีไฟล์ถูกบันทึก — ${failText(t, e)}`);
      toast(failText(t, e), 'err');
      return;
    }
    if (!alive) return;
    t.count = data.length; t.error = null;
    setBusy(false);
    redraw();
    if (!data.length) {
      setStatus('', '');
      toast(`"${t.label}" ยังไม่มีข้อมูล จึงไม่มีไฟล์ให้ดาวน์โหลด`, 'info');
      return;
    }
    const fileName = `${t.name}-${fileStamp()}.csv`;
    try {
      saveFile(fileName, toCsv(data), 'text/csv;charset=utf-8');
    } catch (e) {
      console.warn('csv save', e);
      setStatus('err', 'บันทึกไฟล์ลงเครื่องไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      toast('บันทึกไฟล์ไม่สำเร็จ', 'err');
      return;
    }
    setStatus('ok', `ดาวน์โหลด ${t.label} ${fmt.num(data.length)} แถว เป็นไฟล์ ${fileName} แล้ว`);
  }

  loadCounts();
  return () => { alive = false; };
}

export default {
  id: 'admin',
  title: 'ตั้งค่า',
  icon: 'settings',
  order: 90,
  pages: [
    { id: 'users', title: 'ผู้ใช้ระบบ', mount: mountUsers },
    { id: 'company', title: 'บริษัท', mount: mountCompany },
    { id: 'pin', title: 'เปลี่ยน PIN', mount: mountMyPin },
    { id: 'doc-types', title: 'หมวดเอกสาร', mount: mountDocTypes, visible: () => can('admin') },
    { id: 'backup', title: 'สำรองข้อมูล', mount: mountBackup, visible: () => can('admin') },
  ],
};
