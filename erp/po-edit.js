// Rules for editing a purchase order after it was issued (owner's rule 2026-12-08, migration 0030).
// Pure: no DOM, no Supabase. Tests: node --test erp/po-edit.test.mjs
//
// An order can be edited in every status but "cancelled", and never from the trash. Editing does not move the
// status: an order that is past "issued" is saved with the status it has. Receiving is a status of the whole
// order (there is no received quantity per line), so changing the lines cannot contradict a receiving record.

export const PO_EDIT_STATUSES = ['draft', 'issued', 'ordered', 'sent', 'partial', 'received'];

// `write` = the signed-in person's right to write (can('write')); a viewer never gets the edit button.
export const canEditPo = (order, write) =>
  !!write && !!order && !order.deleted_at && PO_EDIT_STATUSES.includes(order.status);

// Past "issued": the form cannot turn the order back into a draft, and saving keeps the status.
export const keepsStatus = (status) => ['ordered', 'sent', 'partial', 'received'].includes(status);

// The status the form sends. `draft` = the button "บันทึกฉบับร่าง" was used (new, draft and issued orders only).
export const saveStatus = (original, draft) =>
  keepsStatus(original?.status) ? original.status : draft ? 'draft' : 'issued';

const NOTICE = {
  sent: 'ใบนี้ส่งผู้ขายแล้ว',
  partial: 'ใบนี้รับของบางส่วนแล้ว',
  received: 'ใบนี้รับของครบแล้ว',
};
// The warning shown on top of the form; '' = none. It informs, it does not block.
export function editNotice(status) {
  if (!NOTICE[status]) return '';
  return NOTICE[status] + ' การแก้ไขจะไม่ส่งถึงผู้ขายอัตโนมัติ กรุณาแจ้งผู้ขายเองถ้ารายการหรือยอดเปลี่ยน'
    + ' · สถานะและเลขที่ของใบคงเดิม' + (status === 'sent' ? '' : ' · ยอดในรายงานต้นทุนจะเปลี่ยนตามค่าที่แก้')
    + ' · ระบบบันทึกว่าใครแก้ไขและเมื่อไร';
}

// The edits recorded in the order's history (0030), newest first. Status entries ({from, to}) are left out.
export function editEntries(history) {
  return (Array.isArray(history) ? history : [])
    .filter((entry) => entry && entry.edit === true && entry.at)
    .map((entry) => ({
      at: entry.at,
      by: entry.by || null,
      status: entry.status || '',
      before: entry.total_before == null ? null : Number(entry.total_before),
      after: entry.total_after == null ? null : Number(entry.total_after),
    }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

// One line of that list. `names` = Map of user id -> name; `labels` = status texts; `money`, `when` = formatters.
export function editLine(entry, { names, labels = {}, money = String, when = String } = {}) {
  const who = names?.get?.(entry.by) || 'ไม่ทราบชื่อ';
  const total = entry.before != null && entry.after != null && entry.before !== entry.after
    ? ' · ยอดรวม ' + money(entry.before) + ' → ' + money(entry.after) : '';
  return when(entry.at) + ' · ' + who + (entry.status ? ' · ขณะสถานะ ' + (labels[entry.status] || entry.status) : '') + total;
}
