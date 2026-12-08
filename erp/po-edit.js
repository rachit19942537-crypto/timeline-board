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
      // 0031: the order moved to another company (codes) and got another number
      companyBefore: entry.company_before || '',
      companyAfter: entry.company_after || '',
      noBefore: entry.no_before || '',
      noAfter: entry.no_after || '',
    }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

// One line of that list. `names` = Map of user id -> name; `labels` = status texts; `money`, `when` = formatters.
export function editLine(entry, { names, labels = {}, money = String, when = String } = {}) {
  const who = names?.get?.(entry.by) || 'ไม่ทราบชื่อ';
  const total = entry.before != null && entry.after != null && entry.before !== entry.after
    ? ' · ยอดรวม ' + money(entry.before) + ' → ' + money(entry.after) : '';
  const moved = entry.companyBefore && entry.companyAfter
    ? ' · เปลี่ยนบริษัทผู้ออก ' + entry.companyBefore + ' → ' + entry.companyAfter
      + (entry.noBefore && entry.noAfter && entry.noBefore !== entry.noAfter ? ' · เลขที่ ' + entry.noBefore + ' → ' + entry.noAfter : '')
    : '';
  return when(entry.at) + ' · ' + who + (entry.status ? ' · ขณะสถานะ ' + (labels[entry.status] || entry.status) : '') + moved + total;
}

/* ---- changing the company that issues the order (owner's rule 2026-12-08, migration 0031) ----
 * When an order is edited, another company of the group can be chosen. The old number belongs to the old company:
 * unless a number is typed, the order takes the next number of the new company when it is saved. A project
 * belongs to one company, so a project of the old company is taken off the order. */

// Shown under the company choice when the order has payments recorded against it (erp_expenses.po_id): the
// choice is closed from the start, because the database refuses the change (po_has_expenses).
export const COMPANY_LOCKED_BY_EXPENSES = 'ใบนี้มีรายจ่ายผูกอยู่ จึงเปลี่ยนบริษัทผู้ออกไม่ได้ ถ้าต้องเปลี่ยน ให้ยกเลิกการผูกรายจ่ายกับใบนี้ในหน้า การเงิน → ค่าใช้จ่าย ก่อน';

// Did the person choose a company other than the one the order has? A new order never "moves".
export const companyMoved = (original, companyId) => !!original && original.company_id !== companyId;

// Is the text in the box เลขที่ a number typed by the person (sent as manual_number)? The order's own number is
// not, as long as the company stays; after a change of company every typed text is.
export const typedNumber = (value, original, companyId) => {
  const text = String(value ?? '').trim();
  return !!text && (companyMoved(original, companyId) || text !== original?.doc_no);
};

// The warning shown under the company choice, one line per point; [] = the company is the order's own.
// from / to = company codes, next = the number the new company would give now, typed = the typed number or '',
// project = label of the project that was taken off or ''.
export function companyNoticeLines({ original, companyId, from, to, next, typed = '', project = '' }) {
  if (!companyMoved(original, companyId)) return [];
  const number = typed
    ? 'เลขที่จะเปลี่ยนจาก ' + original.doc_no + ' เป็น ' + typed + ' (เลขที่พิมพ์เอง)'
    : 'เลขที่จะเปลี่ยนจาก ' + original.doc_no + ' เป็นเลขถัดไปของบริษัท ' + to + (next ? ' (ตอนนี้คือ ' + next + ')' : '') + ' เมื่อบันทึก';
  return [
    'เปลี่ยนบริษัทผู้ออกจาก ' + from + ' เป็น ' + to,
    number + ' · เลขเดิมจะไม่ถูกนำกลับมาใช้',
    'หัวกระดาษ ลายเซ็น และตราประทับในแบบพิมพ์จะเป็นของบริษัท ' + to,
    project ? 'โครงการ ' + project + ' เป็นของบริษัท ' + from + ' จึงถูกนำออกจากใบนี้ (ใบจะไม่อยู่ในเลขจ๊อบนั้นอีก) เลือกโครงการของบริษัท ' + to + ' ได้ที่ช่องโครงการ' : '',
    original.status && original.status !== 'draft' ? 'ใบนี้ออกแล้ว ถ้าส่งผู้ขายไปแล้ว ผู้ขายยังถือใบเลขเดิม กรุณาแจ้งและส่งใบใหม่เอง' : '',
  ].filter(Boolean);
}
export const companyNotice = (input) => companyNoticeLines(input).join(' · ');
