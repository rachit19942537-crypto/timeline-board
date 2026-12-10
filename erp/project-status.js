// One set of words for where a job is: the eight flow stations, then the four ways a job stops.
// Pure: no DOM, no network. The project page, the list and the edit form all use this.
// The database status (planning / active / on_hold / done / cancelled) stays internal.
// Constraints (migration 0017 and 0028), which this does not change:
//   bid_result is null, won, lost, or not_joined
//   lost / not_joined must be status cancelled (the save trigger also forces that)
//   a job number is allowed only when bid_result is null or won
//   a won job stores no "winner" name (the save trigger clears it; we clear it too and say so first)
// manual_stage (migration 0043) is the station the user placed the job at, or null.
// The screen shows the further of that and the station the documents already prove.
import { norm } from './bids-data.js';
import { STATIONS } from './project-stations.js';

const STAGE_HINT = {
  quote: 'กำลังเสนอราคา',
  won: 'บริษัทเราได้งานนี้',
  order: 'อยู่ขั้นสั่งซื้อหรือนำเข้า',
  receive: 'รอรับของ',
  deliver: 'อยู่ขั้นส่งมอบ',
  invoice: 'อยู่ขั้นวางบิล',
  paid: 'รอรับเงินให้ครบ',
  closed: 'ปิดงานนี้',
};
const STAGE_TONE = { quote: 'gray', won: 'green', closed: 'green' };
// What the status column stores for a station. The screen never shows these words.
const STAGE_STATUS = {
  quote: 'planning',
  won: 'active',
  order: 'active',
  receive: 'active',
  deliver: 'active',
  invoice: 'active',
  paid: 'active',
  closed: 'done',
};

export const STOP_CHOICES = [
  { key: 'on_hold', label: 'พักไว้', hint: 'หยุดชั่วคราว ยังกลับมาทำต่อได้', tone: 'amber' },
  { key: 'cancelled', label: 'ยกเลิก', hint: 'เลิกทำโครงการนี้', tone: 'red' },
  { key: 'lost', label: 'ไม่ได้งาน', hint: 'งานนี้เป็นของบริษัทอื่น โครงการจะจบ', tone: 'red' },
  { key: 'not_joined', label: 'ไม่ได้เข้าร่วม', hint: 'เราไม่ได้เข้าเสนอ โครงการจะจบ', tone: 'gray' },
];

export const PROJECT_STATUS_CHOICES = [
  ...STATIONS.map((s) => ({
    key: s.key, label: s.name, hint: STAGE_HINT[s.key] || s.name, tone: STAGE_TONE[s.key] || 'blue', kind: 'stage',
  })),
  ...STOP_CHOICES.map((s) => ({ ...s, kind: 'stop' })),
];

const RUN = ['planning', 'active', 'on_hold', 'done', 'cancelled'];
const BIDS = ['won', 'lost', 'not_joined'];
const NOT_WON = ['lost', 'not_joined'];
const STOPS = ['on_hold', 'cancelled', 'lost', 'not_joined'];
const STAGE_INDEX = Object.fromEntries(STATIONS.map((s, i) => [s.key, i]));
const choiceByKey = Object.fromEntries(PROJECT_STATUS_CHOICES.map((c) => [c.key, c]));

/** The menu row that matches what the screen shows. A station result wins over the stored status. */
export function visibleFlowKey(project, station) {
  if (station) {
    if (station.hold) return station.hold;
    if (station.current < 0 || station.currentKey === 'finished') return 'closed';
    return STAGE_INDEX[station.currentKey] != null ? station.currentKey : 'quote';
  }
  const bid = BIDS.includes(project?.bid_result) ? project.bid_result : null;
  if (NOT_WON.includes(bid)) return bid;
  if (project?.status === 'on_hold' || project?.status === 'cancelled') return project.status;
  if (project?.status === 'done') return 'closed';
  if (STAGE_INDEX[project?.manual_stage] != null) return project.manual_stage;
  if (bid === 'won' || project?.status === 'active') return 'won';
  return 'quote';
}

export function flowChoiceLabel(key) {
  return choiceByKey[key]?.label || '';
}

/**
 * Turn a menu key, or the edit form, into columns the database accepts.
 * project: the row as stored. input: a choice key, or { status, winner, job_no } from the form
 * (status here is a choice key, the same list as the menu).
 * ctx.paperKey: the station the documents prove, when the caller knows it. Choosing an earlier
 * station does not pull the badge back past the documents; confirm says so.
 * Returns status, bid_result, manual_stage, job_no, winner, patch, before, confirm, unchanged.
 * winner and runner_up are never dropped except winner when the job becomes ours, and that is named in confirm.
 */
export function settleProjectStatus(project, input, ctx = {}) {
  const curStatus = RUN.includes(project?.status) ? project.status : 'planning';
  const curBid = BIDS.includes(project?.bid_result) ? project.bid_result : null;
  const curWinner = String(project?.winner ?? '');
  const curRunner = String(project?.runner_up ?? '');
  const curJob = String(project?.job_no ?? '');
  const curManual = STAGE_INDEX[project?.manual_stage] != null ? project.manual_stage : null;
  const fromForm = input != null && typeof input === 'object';
  const key = fromForm ? String(input.status || '') : String(input || '');
  if (!choiceByKey[key]) return { error: 'ไม่รู้จักสถานะนี้' };

  let status = curStatus;
  let bid = curBid;
  let manual = curManual;
  if (NOT_WON.includes(key)) {
    bid = key;
    status = 'cancelled';
    manual = null;
  } else if (key === 'on_hold') {
    status = 'on_hold';
    if (NOT_WON.includes(bid)) bid = null;
    manual = null;
  } else if (key === 'cancelled') {
    status = 'cancelled';
    if (NOT_WON.includes(bid)) bid = null;
    manual = null;
  } else if (key === 'won') {
    bid = 'won';
    status = 'active';
    manual = 'won';
  } else {
    status = STAGE_STATUS[key];
    manual = key;
    if (NOT_WON.includes(bid)) bid = null;
  }

  // The edit form still has its own "ผลการเสนองาน" box. A not-won result wins over the step,
  // because the database only allows that result on a cancelled job. An empty box clears "won".
  if (fromForm && 'bid_result' in input) {
    const asked = BIDS.includes(input.bid_result) ? input.bid_result : null;
    if (NOT_WON.includes(asked)) {
      bid = asked;
      status = 'cancelled';
      manual = null;
    } else if (asked === 'won' && !NOT_WON.includes(key)) {
      bid = 'won';
    } else if (asked == null && key !== 'won' && !NOT_WON.includes(key) && bid === 'won') {
      bid = null;
    }
  }

  const typedWinner = fromForm && 'winner' in input ? String(input.winner ?? '') : curWinner;
  const typedJob = fromForm && 'job_no' in input ? String(input.job_no ?? '') : curJob;
  const winner = bid === 'won' ? '' : (norm(typedWinner) === norm(curWinner) ? curWinner : norm(typedWinner));
  const job_no = NOT_WON.includes(bid) ? '' : typedJob;

  const next = { status, bid_result: bid, manual_stage: manual, job_no, winner };
  const current = { status: curStatus, bid_result: curBid, manual_stage: curManual, job_no: curJob, winner: curWinner };
  const patch = {};
  if (next.status !== current.status) patch.status = next.status;
  if (next.bid_result !== current.bid_result) patch.bid_result = next.bid_result;
  if (next.manual_stage !== current.manual_stage) patch.manual_stage = next.manual_stage;
  if (next.job_no !== current.job_no) patch.job_no = next.job_no;
  if (norm(next.winner) !== norm(current.winner)) patch.winner = next.winner;

  const notes = [];
  const paperAt = STAGE_INDEX[ctx.paperKey];
  const chosenAt = STAGE_INDEX[key];
  if (paperAt != null && chosenAt != null && paperAt > chosenAt) {
    const paperName = STATIONS[paperAt].name;
    notes.push(`เอกสารพาไปถึงขั้น ${paperName} แล้ว การเลือกขั้นก่อนหน้าจะไม่ดึงป้ายถอย ป้ายจะอยู่ที่ ${paperName}`);
  }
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
  for (const col of Object.keys(patch)) before[col] = current[col];
  return { ...next, patch, before, confirm: notes.join('\n'), unchanged: Object.keys(patch).length === 0 };
}

export const FLOW_STOP_KEYS = STOPS;
