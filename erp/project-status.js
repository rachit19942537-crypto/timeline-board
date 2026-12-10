// One choice for "what happened" on a project, and the status + bid_result the database will accept.
// Pure: no DOM, no network. The project page and the edit form both use this.
// Constraints (migration 0017 and 0028), which this does not change:
//   bid_result is null, won, lost, or not_joined
//   lost / not_joined must be status cancelled (the save trigger also forces that)
//   a job number is allowed only when bid_result is null or won
//   a won job stores no "winner" name (the save trigger clears it; we clear it too and say so first)
import { norm } from './bids-data.js';

export const PROJECT_STATUS_CHOICES = [
  { key: 'planning', label: 'วางแผน', hint: 'ยังไม่เริ่มทำ', tone: 'gray' },
  { key: 'active', label: 'กำลังดำเนินการ', hint: 'กำลังทำอยู่', tone: 'blue' },
  { key: 'on_hold', label: 'พักไว้', hint: 'หยุดชั่วคราว ยังกลับมาทำต่อได้', tone: 'amber' },
  { key: 'done', label: 'เสร็จสิ้น', hint: 'ทำงานจบแล้ว', tone: 'green' },
  { key: 'cancelled', label: 'ยกเลิก', hint: 'เลิกทำโครงการนี้', tone: 'red' },
  { key: 'won', label: 'ได้รับงาน', hint: 'บริษัทเราได้งานนี้', tone: 'green' },
  { key: 'lost', label: 'ไม่ได้งาน', hint: 'งานนี้เป็นของบริษัทอื่น โครงการจะจบ', tone: 'red' },
  { key: 'not_joined', label: 'ไม่ได้เข้าร่วม', hint: 'เราไม่ได้เข้าเสนอ โครงการจะจบ', tone: 'gray' },
];

const RUN = ['planning', 'active', 'on_hold', 'done', 'cancelled'];
const BIDS = ['won', 'lost', 'not_joined'];
const NOT_WON = ['lost', 'not_joined'];

const choiceByKey = Object.fromEntries(PROJECT_STATUS_CHOICES.map((c) => [c.key, c]));

/** The one menu row that matches the badge: lost / not_joined win over the cancelled status they force. */
export function currentStatusChoice(project) {
  const bid = BIDS.includes(project?.bid_result) ? project.bid_result : null;
  if (NOT_WON.includes(bid)) return bid;
  return RUN.includes(project?.status) ? project.status : 'planning';
}

/**
 * Turn a menu key, or the edit form's two boxes, into columns the database accepts.
 * project: the row as stored. input: a choice key, or { status, bid_result, winner, job_no } from the form.
 * Returns status, bid_result, job_no, winner (the values to store), patch (only what changed),
 * confirm (Thai, empty when nothing awkward is about to happen), unchanged, before (for undo).
 * winner and runner_up are never dropped except winner when the job becomes ours, and that is named in confirm.
 */
export function settleProjectStatus(project, input) {
  const curStatus = RUN.includes(project?.status) ? project.status : 'planning';
  const curBid = BIDS.includes(project?.bid_result) ? project.bid_result : null;
  const curWinner = String(project?.winner ?? '');
  const curRunner = String(project?.runner_up ?? '');
  const curJob = String(project?.job_no ?? '');
  const fromForm = input != null && typeof input === 'object';

  let status = curStatus;
  let bid = curBid;
  if (!fromForm) {
    const key = String(input || '');
    if (!choiceByKey[key]) return { error: 'ไม่รู้จักสถานะนี้' };
    if (NOT_WON.includes(key)) {
      bid = key;
      status = 'cancelled';
    } else if (key === 'won') {
      bid = 'won';
      status = (NOT_WON.includes(curBid) || curStatus === 'cancelled') ? 'planning' : curStatus;
    } else {
      status = key;
      if (NOT_WON.includes(curBid)) bid = null;
    }
  } else {
    bid = BIDS.includes(input.bid_result) ? input.bid_result : null;
    status = RUN.includes(input.status) ? input.status : 'planning';
    if (NOT_WON.includes(bid)) status = 'cancelled';
  }

  const typedWinner = fromForm && 'winner' in input ? String(input.winner ?? '') : curWinner;
  const typedJob = fromForm && 'job_no' in input ? String(input.job_no ?? '') : curJob;
  // Keep the stored spelling when only the case differs. The save trigger uppercases on any write.
  const winner = bid === 'won' ? '' : (norm(typedWinner) === norm(curWinner) ? curWinner : norm(typedWinner));
  const job_no = NOT_WON.includes(bid) ? '' : typedJob;

  const next = { status, bid_result: bid, job_no, winner };
  const current = { status: curStatus, bid_result: curBid, job_no: curJob, winner: curWinner };
  const patch = {};
  if (next.status !== current.status) patch.status = next.status;
  if (next.bid_result !== current.bid_result) patch.bid_result = next.bid_result;
  if (next.job_no !== current.job_no) patch.job_no = next.job_no;
  if (norm(next.winner) !== norm(current.winner)) patch.winner = next.winner;

  const notes = [];
  if ('winner' in patch && patch.winner === '' && norm(curWinner)) {
    notes.push('ชื่อผู้ได้งานที่บันทึกไว้จะถูกล้าง เพราะบริษัทเราได้งาน');
  }
  if (NOT_WON.includes(curBid) && bid == null && (norm(curWinner) || norm(curRunner))) {
    notes.push('ผลเสนองานจะยังไม่ระบุ แต่ชื่อผู้ได้งานและคู่เทียบที่บันทึกไว้จะยังอยู่');
  }
  if ('job_no' in patch && patch.job_no === '' && curJob.trim()) {
    notes.push(`เลขจ๊อบ ${curJob.trim()} จะถูกเอาออก เพราะงานที่ไม่ได้เก็บเลขจ๊อบไม่ได้`);
  }

  const before = {};
  for (const key of Object.keys(patch)) before[key] = current[key];
  return { ...next, patch, before, confirm: notes.join('\n'), unchanged: Object.keys(patch).length === 0 };
}
