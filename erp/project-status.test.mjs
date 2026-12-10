// The one status menu and the edit form must write the same columns. Run: node erp/project-status.test.mjs
import { PROJECT_STATUS_CHOICES, currentStatusChoice, settleProjectStatus } from './project-status.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a === b) pass++;
  else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); }
};

const row = (more = {}) => ({ status: 'active', bid_result: null, winner: '', runner_up: '', job_no: '', ...more });
const cols = (project, input) => {
  const s = settleProjectStatus(project, input);
  return { status: s.status, bid_result: s.bid_result, job_no: s.job_no, winner: s.winner, confirm: s.confirm, unchanged: s.unchanged, patch: s.patch };
};

eq('eight choices', PROJECT_STATUS_CHOICES.map((c) => c.key),
  ['planning', 'active', 'on_hold', 'done', 'cancelled', 'won', 'lost', 'not_joined']);

eq('current: status, unless the job was not won', [
  currentStatusChoice(row()),
  currentStatusChoice(row({ status: 'on_hold' })),
  currentStatusChoice(row({ status: 'cancelled', bid_result: 'lost', winner: 'ACME' })),
  currentStatusChoice(row({ status: 'cancelled', bid_result: 'not_joined' })),
  currentStatusChoice(row({ status: 'planning', bid_result: 'won' })),
  currentStatusChoice({}),
], ['active', 'on_hold', 'lost', 'not_joined', 'planning', 'planning']);

const plain = row();
eq('วางแผน', cols(plain, 'planning'), { status: 'planning', bid_result: null, job_no: '', winner: '', confirm: '', unchanged: false, patch: { status: 'planning' } });
eq('กำลังดำเนินการ is a no-op on an active job', cols(plain, 'active').unchanged, true);
eq('พักไว้', cols(plain, 'on_hold').patch, { status: 'on_hold' });
eq('เสร็จสิ้น', cols(plain, 'done').patch, { status: 'done' });
eq('ยกเลิก keeps an empty result', cols(plain, 'cancelled'), { status: 'cancelled', bid_result: null, job_no: '', winner: '', confirm: '', unchanged: false, patch: { status: 'cancelled' } });
eq('ได้รับงาน on a running job keeps the status', cols(plain, 'won').patch, { bid_result: 'won' });
eq('ไม่ได้งาน', cols(plain, 'lost'), { status: 'cancelled', bid_result: 'lost', job_no: '', winner: '', confirm: '', unchanged: false, patch: { status: 'cancelled', bid_result: 'lost' } });
eq('ไม่ได้เข้าร่วม', cols(plain, 'not_joined').patch, { status: 'cancelled', bid_result: 'not_joined' });

const lost = row({ status: 'cancelled', bid_result: 'lost', winner: 'Acme', runner_up: 'sei', job_no: 'JS69001' });
eq('back to วางแผน clears the result and keeps the names', cols(lost, 'planning'), {
  status: 'planning', bid_result: null, job_no: 'JS69001', winner: 'Acme',
  confirm: 'ผลเสนองานจะยังไม่ระบุ แต่ชื่อผู้ได้งานและคู่เทียบที่บันทึกไว้จะยังอยู่',
  unchanged: false, patch: { status: 'planning', bid_result: null },
});
eq('ยกเลิก from ไม่ได้งาน drops the result so the badge can say ยกเลิก', cols(lost, 'cancelled').patch, { bid_result: null });
eq('ได้รับงาน from ไม่ได้งาน asks before the winner name is cleared', cols(lost, 'won'), {
  status: 'planning', bid_result: 'won', job_no: 'JS69001', winner: '',
  confirm: 'ชื่อผู้ได้งานที่บันทึกไว้จะถูกล้าง เพราะบริษัทเราได้งาน',
  unchanged: false, patch: { status: 'planning', bid_result: 'won', winner: '' },
});
eq('ไม่ได้งาน again changes nothing', cols(row({ status: 'cancelled', bid_result: 'lost', winner: 'ACME' }), 'lost').unchanged, true);
eq('a job number cannot stay on a job we did not get', cols(row({ job_no: 'JS69001' }), 'not_joined'), {
  status: 'cancelled', bid_result: 'not_joined', job_no: '', winner: '',
  confirm: 'เลขจ๊อบ JS69001 จะถูกเอาออก เพราะงานที่ไม่ได้เก็บเลขจ๊อบไม่ได้',
  unchanged: false, patch: { status: 'cancelled', bid_result: 'not_joined', job_no: '' },
});
eq('undo keeps the fields the patch changed', settleProjectStatus(lost, 'won').before, { status: 'cancelled', bid_result: 'lost', winner: 'Acme' });

eq('unknown choice', settleProjectStatus(plain, 'maybe').error, 'ไม่รู้จักสถานะนี้');

// The edit form's two boxes land on the same columns as the menu.
const form = (project, status, bid, more = {}) => cols(project, { status, bid_result: bid, winner: more.winner ?? project.winner, job_no: more.job_no ?? project.job_no });
eq('form ไม่ได้งาน matches the menu', [form(plain, 'planning', 'lost').status, form(plain, 'planning', 'lost').bid_result], ['cancelled', 'lost']);
eq('form ได้รับงาน + กำลังดำเนินการ matches the menu', form(plain, 'active', 'won').patch, { bid_result: 'won' });
eq('form พักไว้ matches the menu', form(plain, 'on_hold', '').patch, { status: 'on_hold' });
eq('form does not drop a winner when the result is simply cleared', form(lost, 'planning', '', { job_no: 'JS69001' }).winner, 'Acme');
eq('form ได้รับงาน clears the winner and says so', form(lost, 'active', 'won').confirm, 'ชื่อผู้ได้งานที่บันทึกไว้จะถูกล้าง เพราะบริษัทเราได้งาน');
eq('a won job that is put on hold stays won', cols(row({ bid_result: 'won' }), 'on_hold').patch, { status: 'on_hold' });

console.log(fail ? `FAIL ${fail}` : `ok ${pass}`);
process.exit(fail ? 1 : 0);
