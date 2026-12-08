import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PO_EDIT_STATUSES, canEditPo, keepsStatus, saveStatus, editNotice, editEntries, editLine, companyMoved, typedNumber, companyNotice } from './po-edit.js';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('edit button: every status but cancelled, never in the trash, never for a viewer', () => {
  for (const status of ['draft', 'issued', 'ordered', 'sent', 'partial', 'received']) {
    assert.equal(canEditPo({ status }, true), true, status);
    assert.equal(canEditPo({ status }, false), false, status + ' viewer');
    assert.equal(canEditPo({ status, deleted_at: '2026-12-08T00:00:00Z' }, true), false, status + ' in the trash');
  }
  assert.equal(canEditPo({ status: 'cancelled' }, true), false);
  assert.equal(canEditPo({ status: 'something-new' }, true), false);
  assert.equal(canEditPo(null, true), false);
  assert.deepEqual(PO_EDIT_STATUSES, ['draft', 'issued', 'ordered', 'sent', 'partial', 'received']);
});

test('saving never moves an order that is past issued', () => {
  for (const status of ['ordered', 'sent', 'partial', 'received']) {
    assert.equal(keepsStatus(status), true);
    assert.equal(saveStatus({ status }, false), status);
    assert.equal(saveStatus({ status }, true), status, 'not even the draft button');
  }
  // as before for a new order, a draft and an issued order
  assert.equal(saveStatus(null, true), 'draft');
  assert.equal(saveStatus(null, false), 'issued');
  assert.equal(saveStatus({ status: 'draft' }, false), 'issued');
  assert.equal(saveStatus({ status: 'issued' }, false), 'issued');
  assert.equal(saveStatus({ status: 'issued' }, true), 'draft');
  assert.equal(keepsStatus('draft') || keepsStatus('issued') || keepsStatus('cancelled'), false);
});

test('warning on the form for sent, partial and received only', () => {
  assert.match(editNotice('sent'), /^ใบนี้ส่งผู้ขายแล้ว การแก้ไขจะไม่ส่งถึงผู้ขายอัตโนมัติ/);
  assert.match(editNotice('partial'), /^ใบนี้รับของบางส่วนแล้ว การแก้ไขจะไม่ส่งถึงผู้ขายอัตโนมัติ/);
  assert.match(editNotice('received'), /^ใบนี้รับของครบแล้ว การแก้ไขจะไม่ส่งถึงผู้ขายอัตโนมัติ/);
  for (const status of ['sent', 'partial', 'received']) assert.match(editNotice(status), /สถานะและเลขที่ของใบคงเดิม/);
  for (const status of ['draft', 'issued', 'ordered', 'cancelled', undefined]) assert.equal(editNotice(status), '');
});

test('edit history: only edit entries, newest first, status entries untouched', () => {
  const history = [
    { from: null, to: 'issued', at: '2026-12-01T02:00:00Z', by: 'u1' },
    { from: 'issued', to: 'sent', at: '2026-12-02T02:00:00Z', by: 'u1' },
    { edit: true, status: 'sent', at: '2026-12-03T02:00:00Z', by: 'u2', total_before: 267.5, total_after: 53.5 },
    { from: 'sent', to: 'received', at: '2026-12-04T02:00:00Z', by: 'u1' },
    { edit: true, status: 'received', at: '2026-12-05T02:00:00Z', by: 'u1', total_before: 53.5, total_after: 53.5 },
    { edit: 'yes', at: '2026-12-06T02:00:00Z' }, null,
  ];
  const edits = editEntries(history);
  assert.deepEqual(edits.map((e) => [e.status, e.by, e.before, e.after]), [['received', 'u1', 53.5, 53.5], ['sent', 'u2', 267.5, 53.5]]);
  assert.deepEqual(editEntries(null), []);
  assert.deepEqual(editEntries('x'), []);
  const names = new Map([['u2', 'สมชาย (สมมติ)']]);
  const opts = { names, labels: { sent: 'ส่งผู้ขายแล้ว' }, money: (n) => n.toFixed(2), when: (t) => t.slice(0, 10) };
  assert.equal(editLine(edits[1], opts), '2026-12-03 · สมชาย (สมมติ) · ขณะสถานะ ส่งผู้ขายแล้ว · ยอดรวม 267.50 → 53.50');
  assert.equal(editLine(edits[0], opts), '2026-12-05 · ไม่ทราบชื่อ · ขณะสถานะ received');
  // the list's "reopen to the status before received" rule reads entries with a `to`: an edit entry has none
  assert.equal(history.filter((x) => x && x.to === 'received').length, 1);
});

test('the screens use these rules, and the database agrees', async () => {
  const [list, old, sql] = await Promise.all([read('./modules/quotation-purchase.js'), read('./modules/purchase.js'),
    read('../supabase/migrations/0030_po_edit_after_issue.sql')]);
  assert.match(list, /canEditPo\(o, write\)/);
  assert.match(list, /saveStatus\(original, draft\)/);
  assert.match(list, /editNotice\(original\?\.status\)/);
  assert.doesNotMatch(list, /\['draft', 'issued', 'ordered'\]\.includes/);
  assert.doesNotMatch(list, /สถานะนี้แก้ไขรายการไม่ได้/);
  assert.match(old, /canEditPo\(row, can\('write'\)\)/);
  assert.match(old, /editEntries\(row\.history\)/);   // the detail page lists the edits in Thai
  assert.doesNotMatch(old, /\['draft','issued','ordered'\]\.includes\(row\.status\)/);
  // database: partial unlocked, cancelled locked, status kept, quotation and invoice locks as before
  assert.doesNotMatch(sql, /p_kind = 'po' and v_status = 'partial'/);
  assert.match(sql, /or \(p_kind = 'po' and v_status = 'cancelled'\)/);
  assert.match(sql, /\(p_kind = 'quotation' and v_status in \('won','lost'\)\)/);
  assert.match(sql, /or \(p_kind = 'invoice' and v_status <> 'draft'\)/);
  assert.match(sql, /v_stored not in \('draft','issued'\) then v_status := v_stored/);
  assert.match(sql, /if p_expected_updated_at is not null and v_updated is distinct from p_expected_updated_at then\s+raise exception 'conflict'/);
  assert.match(sql, /if v_deleted is not null then raise exception 'locked_status'/);
  assert.doesNotMatch(sql, /\b(drop|alter)\s+table\b/i);
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ''), /\b(tasks|categories)\b/);
});

test('changing the issuing company: number, typed number and the warning', () => {
  const original = { id: 'o1', company_id: 1, doc_no: 'DPS69-141', status: 'sent' };
  assert.equal(companyMoved(original, 1), false);
  assert.equal(companyMoved(original, 2), true);
  assert.equal(companyMoved(null, 2), false, 'a new order does not move');
  // the order's own number is not a typed number while the company stays
  assert.equal(typedNumber('DPS69-141', original, 1), false);
  assert.equal(typedNumber(' DPS69-200 ', original, 1), true);
  assert.equal(typedNumber('', original, 1), false);
  // after a change of company every text in the box is a typed number, the old number too
  assert.equal(typedNumber('DPS69-141', original, 2), true);
  assert.equal(typedNumber('  ', original, 2), false);
  assert.equal(typedNumber('X-1', null, 1), true);

  assert.equal(companyNotice({ original, companyId: 1, from: 'SEI', to: 'SEI' }), '');
  assert.equal(companyNotice({ original: null, companyId: 2, from: '', to: 'BDS' }), '');
  const auto = companyNotice({ original, companyId: 2, from: 'SEI', to: 'BDS', next: 'B69/031' });
  assert.match(auto, /^เปลี่ยนบริษัทผู้ออกจาก SEI เป็น BDS · เลขที่จะเปลี่ยนจาก DPS69-141 เป็นเลขถัดไปของบริษัท BDS \(ตอนนี้คือ B69\/031\) เมื่อบันทึก · เลขเดิมจะไม่ถูกนำกลับมาใช้/);
  assert.match(auto, /หัวกระดาษ ลายเซ็น และตราประทับในแบบพิมพ์จะเป็นของบริษัท BDS/);
  assert.match(auto, /ผู้ขายยังถือใบเลขเดิม/);
  assert.doesNotMatch(auto, /โครงการ/);
  const typed = companyNotice({ original, companyId: 2, from: 'SEI', to: 'BDS', next: 'B69/031', typed: 'B69/099', project: 'JS69001 · งานสมมติ' });
  assert.match(typed, /เลขที่จะเปลี่ยนจาก DPS69-141 เป็น B69\/099 \(เลขที่พิมพ์เอง\)/);
  assert.match(typed, /โครงการ JS69001 · งานสมมติ เป็นของบริษัท SEI จึงถูกนำออกจากใบนี้/);
  assert.doesNotMatch(companyNotice({ original: { ...original, status: 'draft' }, companyId: 2, from: 'SEI', to: 'BDS' }), /ผู้ขายยังถือ/);
});

test('edit history says which company and number the order had', () => {
  const [moved, plain] = editEntries([
    { edit: true, status: 'sent', at: '2026-12-08T03:00:00Z', by: 'u1', total_before: 100, total_after: 100 },
    { edit: true, status: 'sent', at: '2026-12-08T04:00:00Z', by: 'u1', total_before: 100, total_after: 120,
      company_before: 'SEI', company_after: 'BDS', no_before: 'DPS69-141', no_after: 'B69/031' },
    { from: 'sent', to: 'sent', oldNo: 'DPS69-141', newNo: 'B69/031', at: '2026-12-08T04:00:00Z', by: 'u1' },
  ]);
  const opts = { names: new Map([['u1', 'มาลี (สมมติ)']]), labels: { sent: 'ส่งผู้ขายแล้ว' }, money: (n) => n.toFixed(2), when: (t) => t.slice(11, 16) };
  assert.equal(editLine(moved, opts), '04:00 · มาลี (สมมติ) · ขณะสถานะ ส่งผู้ขายแล้ว · เปลี่ยนบริษัทผู้ออก SEI → BDS · เลขที่ DPS69-141 → B69/031 · ยอดรวม 100.00 → 120.00');
  assert.equal(editLine(plain, opts), '04:00 · มาลี (สมมติ) · ขณะสถานะ ส่งผู้ขายแล้ว'.replace('04:00', '03:00'));
});

test('0031: the form lets the company be chosen on edit, the database agrees', async () => {
  const [form, sql, core] = await Promise.all([read('./modules/quotation-purchase.js'), read('../supabase/migrations/0031_po_change_company.sql'), read('./core.js')]);
  assert.doesNotMatch(form, /disabled: !!original,\s+onchange: \(\) => \{\s+c = co;/);
  assert.match(form, /if \(original\) switchCompany\(\);/);
  assert.match(form, /manual = typedNumber\(number\.value, original, c\.id\)/);
  assert.match(form, /x\.to === 'received' && x\.from !== 'received'/);
  assert.match(core, /po_has_expenses: 'ใบนี้มีรายจ่ายผูกอยู่ จึงเปลี่ยนบริษัทผู้ออกไม่ได้/);
  assert.match(form, /disabled: !!original\?\.expenseLocked,/);   // closed up front, with the reason under the choice
  assert.match(form, /hint\(COMPANY_LOCKED_BY_EXPENSES\)/);
  assert.match(core, /project_other_company: '/);
  // only purchase orders may change company; quotations and invoices keep bad_company
  assert.match(sql, /\(v_exists and v_company<>v_existing_company and p_kind<>'po'\) then raise exception 'bad_company'/);
  assert.match(sql, /if not exists\(select from public\.erp_company where id=v_company\)/);
  assert.match(sql, /raise exception 'po_has_expenses'/);
  assert.match(sql, /raise exception 'project_other_company'/);
  assert.match(sql, /if v_moved then v_doc_no := coalesce\(v_manual,public\.erp_issue_company_number\(v_company,'po'\)\); end if;/);
  // everything of 0030 is still there
  assert.match(sql, /or \(p_kind = 'po' and v_status = 'cancelled'\)/);
  assert.match(sql, /v_stored not in \('draft','issued'\) then v_status := v_stored/);
  assert.match(sql, /raise exception 'conflict'/);
  assert.match(sql, /if v_deleted is not null then raise exception 'locked_status'/);
  assert.doesNotMatch(sql, /\b(drop|alter)\s+table\b/i);
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ''), /\b(tasks|categories)\b/);
});
