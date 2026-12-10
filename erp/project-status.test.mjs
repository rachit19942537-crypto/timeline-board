// The one status menu and the edit form must write the same columns. Run: node erp/project-status.test.mjs
import { PROJECT_STATUS_CHOICES, visibleFlowKey, settleProjectStatus } from './project-status.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a === b) pass++;
  else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); }
};

const row = (more = {}) => ({ status: 'active', bid_result: null, winner: '', runner_up: '', job_no: '', manual_stage: null, ...more });
const cols = (project, input, ctx) => {
  const s = settleProjectStatus(project, input, ctx);
  return {
    status: s.status, bid_result: s.bid_result, manual_stage: s.manual_stage,
    job_no: s.job_no, winner: s.winner, confirm: s.confirm, unchanged: s.unchanged, patch: s.patch, error: s.error,
  };
};

eq('twelve choices, flow then stops', PROJECT_STATUS_CHOICES.map((c) => c.key),
  ['quote', 'won', 'order', 'receive', 'deliver', 'invoice', 'paid', 'closed', 'on_hold', 'cancelled', 'lost', 'not_joined']);
eq('choice labels are the flow names', PROJECT_STATUS_CHOICES.slice(0, 8).map((c) => c.label),
  ['เสนอราคา', 'ได้รับงาน', 'สั่งซื้อ/นำเข้า', 'รับของ', 'ส่งมอบงาน', 'วางบิล', 'รับเงินครบ', 'ปิดงาน']);

eq('visible step from the row when no station is passed', [
  visibleFlowKey(row()),
  visibleFlowKey(row({ status: 'on_hold' })),
  visibleFlowKey(row({ status: 'cancelled', bid_result: 'lost', winner: 'ACME' })),
  visibleFlowKey(row({ status: 'cancelled', bid_result: 'not_joined' })),
  visibleFlowKey(row({ status: 'planning', bid_result: 'won' })),
  visibleFlowKey(row({ status: 'done' })),
  visibleFlowKey(row({ manual_stage: 'deliver' })),
  visibleFlowKey({}),
], ['won', 'on_hold', 'lost', 'not_joined', 'won', 'closed', 'deliver', 'quote']);

eq('a station result wins over the stored status', visibleFlowKey(row(), { hold: null, current: 2, currentKey: 'order' }), 'order');
eq('a finished station is the ปิดงาน choice', visibleFlowKey(row({ status: 'done' }), { hold: null, current: -1, currentKey: 'finished' }), 'closed');
eq('a held station is the stop', visibleFlowKey(row(), { hold: 'lost', current: 0, currentKey: 'quote' }), 'lost');

const plain = row();
eq('เสนอราคา', cols(plain, 'quote').patch, { status: 'planning', manual_stage: 'quote' });
eq('ได้รับงาน sets the result and the step, and does not push the status past it', cols(plain, 'won').patch, { bid_result: 'won', manual_stage: 'won' });
eq('สั่งซื้อ/นำเข้า', cols(plain, 'order').patch, { manual_stage: 'order' });
eq('รับของ', cols(plain, 'receive').patch, { manual_stage: 'receive' });
eq('ส่งมอบงาน does not invent a delivery date', cols(plain, 'deliver').patch, { manual_stage: 'deliver' });
eq('วางบิล', cols(plain, 'invoice').patch, { manual_stage: 'invoice' });
eq('รับเงินครบ', cols(plain, 'paid').patch, { manual_stage: 'paid' });
eq('ปิดงาน', cols(plain, 'closed').patch, { status: 'done', manual_stage: 'closed' });
eq('พักไว้ clears a hand-set step', cols(row({ manual_stage: 'order' }), 'on_hold').patch, { status: 'on_hold', manual_stage: null });
eq('ยกเลิก clears a hand-set step', cols(row({ manual_stage: 'order' }), 'cancelled').patch, { status: 'cancelled', manual_stage: null });
eq('ไม่ได้งาน clears a hand-set step', cols(row({ manual_stage: 'order' }), 'lost').patch, { status: 'cancelled', bid_result: 'lost', manual_stage: null });
eq('ยกเลิก', cols(plain, 'cancelled').patch, { status: 'cancelled' });
eq('ไม่ได้งาน', cols(plain, 'lost').patch, { status: 'cancelled', bid_result: 'lost' });
eq('ไม่ได้เข้าร่วม drops the job number', cols(row({ job_no: 'JS69001' }), 'not_joined'), {
  status: 'cancelled', bid_result: 'not_joined', manual_stage: null, job_no: '', winner: '',
  confirm: 'เลขจ๊อบ JS69001 จะถูกเอาออก เพราะงานที่ไม่ได้เก็บเลขจ๊อบไม่ได้',
  unchanged: false, patch: { status: 'cancelled', bid_result: 'not_joined', job_no: '' }, error: undefined,
});

eq('same step again changes nothing', cols(row({ bid_result: 'won', manual_stage: 'won' }), 'won').unchanged, true);
eq('going back behind the papers says the badge will not move', cols(plain, 'quote', { paperKey: 'order' }).confirm,
  'เอกสารพาไปถึงขั้น สั่งซื้อ/นำเข้า แล้ว การเลือกขั้นก่อนหน้าจะไม่ดึงป้ายถอย ป้ายจะอยู่ที่ สั่งซื้อ/นำเข้า');

const lost = row({ status: 'cancelled', bid_result: 'lost', winner: 'Acme', runner_up: 'sei', job_no: '', manual_stage: null });
eq('เสนอราคา from ไม่ได้งาน keeps the names', cols(lost, 'quote'), {
  status: 'planning', bid_result: null, manual_stage: 'quote', job_no: '', winner: 'Acme',
  confirm: 'ผลเสนองานจะยังไม่ระบุ แต่ชื่อผู้ได้งานและคู่เทียบที่บันทึกไว้จะยังอยู่',
  unchanged: false, patch: { status: 'planning', bid_result: null, manual_stage: 'quote' }, error: undefined,
});
eq('ได้รับงาน from ไม่ได้งาน asks before the winner name is cleared', cols(lost, 'won').confirm, 'ชื่อผู้ได้งานที่บันทึกไว้จะถูกล้าง เพราะบริษัทเราได้งาน');
eq('ได้รับงาน from ไม่ได้งาน lands on active and the won step', cols(lost, 'won').patch, { status: 'active', bid_result: 'won', manual_stage: 'won', winner: '' });
eq('ปิดงาน from ไม่ได้งาน clears the result so the row stays legal', cols(lost, 'closed').patch, { status: 'done', bid_result: null, manual_stage: 'closed' });
eq('ยกเลิก from ไม่ได้งาน drops the result so the badge can say ยกเลิก', cols(lost, 'cancelled').patch, { bid_result: null });
eq('ไม่ได้งาน again changes nothing', cols(row({ status: 'cancelled', bid_result: 'lost', winner: 'ACME' }), 'lost').unchanged, true);
eq('a won job that is put on hold stays won', cols(row({ bid_result: 'won', manual_stage: 'won' }), 'on_hold').patch, { status: 'on_hold', manual_stage: null });
eq('undo keeps the fields the patch changed', settleProjectStatus(lost, 'won').before, { status: 'cancelled', bid_result: 'lost', manual_stage: null, winner: 'Acme' });
eq('unknown choice', settleProjectStatus(plain, 'maybe').error, 'ไม่รู้จักสถานะนี้');

const form = (project, status, bid, more = {}) => cols(project, { status, bid_result: bid, winner: more.winner ?? project.winner, job_no: more.job_no ?? project.job_no });
eq('form ไม่ได้งาน matches the menu', [form(plain, 'quote', 'lost').status, form(plain, 'quote', 'lost').bid_result, form(plain, 'quote', 'lost').manual_stage], ['cancelled', 'lost', null]);
eq('form ได้รับงาน on สั่งซื้อ/นำเข้า writes both', form(plain, 'order', 'won').patch, { bid_result: 'won', manual_stage: 'order' });
eq('form พักไว้ matches the menu', form(plain, 'on_hold', '').patch, { status: 'on_hold' });
eq('form does not drop a winner when the result is simply cleared', form(lost, 'quote', '', { job_no: '' }).winner, 'Acme');
eq('form keeps the stored spelling when only the case differs', form(lost, 'quote', '', { winner: 'acme' }).winner, 'Acme');
eq('form ได้รับงาน clears the winner and says so', form(lost, 'won', 'won').confirm, 'ชื่อผู้ได้งานที่บันทึกไว้จะถูกล้าง เพราะบริษัทเราได้งาน');

console.log(fail ? `FAIL ${fail}` : `ok ${pass}`);
process.exit(fail ? 1 : 0);
