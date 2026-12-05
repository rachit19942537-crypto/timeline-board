// Hand-worked cases for the station line of a guarantee letter (guaranteeStations in erp/project-stations.js).
// Run: node erp/guarantee-stations.test.mjs
// The status of every case comes from fromDB() / classify() of erp/guarantee-rules.js, exactly as the register does it:
// the station line only reads that answer. One letter per station: D done, C current, N still ahead, S skipped.
import { guaranteeStations as GS, guaranteeCounts, LG_STATIONS, STATIONS, stationCounts, projectStations } from './project-stations.js';
import { fromDB, parseThaiDate, iso, labels, isActive } from './guarantee-rules.js';
const TODAY = '2026-12-05';
const now = parseThaiDate(TODAY);
let pass = 0, fail = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); } };
const letters = (r) => r.stations.map((s) => ({ done: 'D', current: 'C', next: 'N', skipped: 'S' })[s.state]).join('');
// a register row → the record of the rules → its stations (the same three steps as erp/modules/guarantees.js)
const rec = (db) => fromDB({ id: 'g1', company_code: 'SEI', subject: 'TEST', ...db }, now);
const of = (r) => GS({ status: r.st, days: r.days, start: iso(r.dStart), end: iso(r.dEnd), returnedDate: r.db.returned_date, today: TODAY });
const lg = (db) => of(rec(db));

eq('station list', LG_STATIONS.map((s) => s.name), ['รอออกหนังสือ', 'ออกแล้ว ยังมีผล', 'ใกล้ครบกำหนด', 'ครบกำหนด รอรับคืน', 'คืนแล้ว']);
eq('every status of the rules has a station', Object.keys(labels).map((st) => GS({ status: st, days: st === 'late' ? -3 : st === 'old' ? -400 : 10, today: TODAY }).bucket),
  ['lg_active', 'lg_soon', 'lg_due', 'lg_due', 'lg_back', 'no_end', 'lg_wait']);

// ---------- not issued yet: neither date recorded
let r = lg({});
eq('pend: status', rec({}).st, 'pend');
eq('pend: stations', [letters(r), r.label, r.waiting, r.late, r.flag, r.bucket, r.currentKey],
  ['CNNNN', 'ขั้นที่ 1 จาก 5: รอออกหนังสือ', 'ยังไม่ได้บันทึกวันที่เริ่มค้ำและวันที่สิ้นสุดค้ำ · รอออกหนังสือ', null, null, 'lg_wait', 'lg_wait']);

// ---------- in force: more than 90 days left
r = lg({ start_date: '2026-06-01', end_date: '2027-06-01' });
eq('ok: status', [rec({ start_date: '2026-06-01', end_date: '2027-06-01' }).st, rec({ start_date: '2026-06-01', end_date: '2027-06-01' }).days], ['ok', 178]);
eq('ok: stations', [letters(r), r.label, r.waiting, r.late, r.flag, r.bucket],
  ['DCNNN', 'ขั้นที่ 2 จาก 5: ออกแล้ว ยังมีผล', 'หนังสือยังมีผล · ครบกำหนด 1 มิ.ย. 2570 (อีก 178 วัน)', null, null, 'lg_active']);
eq('ok: dates under the stations', r.stations.map((s) => s.docs.map((d) => d.no + ' ' + d.date)),
  [[], ['วันที่เริ่มค้ำ 2026-06-01'], ['เริ่มนับ 90 วันก่อนครบกำหนด 2027-03-03'], ['วันที่สิ้นสุดค้ำ 2027-06-01'], []]);
r = lg({ end_date: '2027-03-06' });
eq('91 days left is still in force', [rec({ end_date: '2027-03-06' }).days, letters(r), r.bucket], [91, 'DCNNN', 'lg_active']);

// ---------- issued, no end date
r = lg({ start_date: '2026-06-01' });
eq('na: status', rec({ start_date: '2026-06-01' }).st, 'na');
eq('na: stays at in force, flagged, counted apart', [letters(r), r.label, r.waiting, r.late, r.flag, r.bucket, r.currentKey, r.hold],
  ['DCNNN', 'ขั้นที่ 2 จาก 5: ออกแล้ว ยังมีผล', 'ออกหนังสือแล้ว แต่ไม่ได้ระบุวันที่สิ้นสุดค้ำ จึงยังนับวันครบกำหนดไม่ได้ · เริ่มค้ำเมื่อ 1 มิ.ย. 2569', null,
    { label: 'ไม่ระบุวันสิ้นสุด', tone: 'amber' }, 'no_end', 'lg_active', null]);

// ---------- near the end: 90 days or fewer
r = lg({ start_date: '2026-01-01', end_date: '2027-03-05' });
eq('warn at exactly 90 days', [rec({ end_date: '2027-03-05' }).st, rec({ end_date: '2027-03-05' }).days, letters(r), r.label, r.waiting, r.late, r.bucket],
  ['warn', 90, 'DDCNN', 'ขั้นที่ 3 จาก 5: ใกล้ครบกำหนด', 'จะครบกำหนดในอีก 90 วัน · ครบกำหนด 5 มี.ค. 2570 · เตรียมรับคืนหนังสือ', null, 'lg_soon']);
r = lg({ end_date: TODAY });
eq('due today is still "near the end", not late', [rec({ end_date: TODAY }).st, letters(r), r.waiting, r.late], ['warn', 'DDCNN', 'ครบกำหนดวันนี้ · ครบกำหนด 5 ธ.ค. 2569 · เตรียมรับคืนหนังสือ', null]);

// ---------- past the end date, not returned
r = lg({ start_date: '2025-12-01', end_date: '2026-12-04' });
eq('late by one day', [rec({ end_date: '2026-12-04' }).st, letters(r), r.label, r.waiting, r.late, r.flag, r.bucket],
  ['late', 'DDDCN', 'ขั้นที่ 4 จาก 5: ครบกำหนด รอรับคืน', 'ครบกำหนดแล้ว ยังไม่ได้บันทึกว่ารับคืนหนังสือ · ครบกำหนดเมื่อ 4 ธ.ค. 2569',
    { days: 1, text: 'เลยกำหนด 1 วัน', short: 'เลย 1 วัน' }, null, 'lg_due']);
r = lg({ end_date: '2025-12-05' });
eq('365 days over is late, not yet "more than a year"', [rec({ end_date: '2025-12-05' }).st, r.late, r.flag], ['late', { days: 365, text: 'เลยกำหนด 365 วัน', short: 'เลย 365 วัน' }, null]);
r = lg({ end_date: '2025-12-04' });
eq('366 days over: expired more than a year, same station with a red flag', [rec({ end_date: '2025-12-04' }).st, letters(r), r.late, r.flag, r.bucket],
  ['old', 'DDDCN', { days: 366, text: 'หมดอายุเกิน 1 ปี · เลยกำหนด 366 วัน', short: 'เลย 366 วัน' }, { label: 'หมดอายุเกิน 1 ปี', tone: 'red' }, 'lg_due']);
r = lg({ end_date: '2022-01-10' });
eq('long overdue: the days are written with a thousands comma', r.late.text, 'หมดอายุเกิน 1 ปี · เลยกำหนด 1,790 วัน');

// ---------- returned
r = lg({ start_date: '2025-06-01', end_date: '2026-06-01', returned: true, returned_date: '2026-07-15' });
eq('returned after the end date: every station passed', [rec({ end_date: '2026-06-01', returned: true }).st, letters(r), r.current, r.label, r.currentKey, r.currentName, r.waiting, r.late, r.bucket],
  ['done', 'DDDDD', -1, 'ครบทุกขั้น: คืนแล้ว', 'finished', 'คืนแล้ว', '', null, 'lg_back']);
eq('returned: the day it went back is under the last station', r.stations[4].docs, [{ kind: 'date', no: 'วันที่คืนหนังสือค้ำ', date: '2026-07-15', status: '' }]);
r = lg({ start_date: '2026-06-01', end_date: '2027-06-01', returned: true, returned_date: '2026-09-01' });
eq('returned long before the end: never stood at "near the end" or "waiting to come back"', letters(r), 'DDSSD');
r = lg({ start_date: '2026-06-01', end_date: '2026-10-01', returned: true, returned_date: '2026-09-01' });
eq('returned inside the last 90 days', letters(r), 'DDDSD');
r = lg({ start_date: '2026-06-01', end_date: '2026-10-01', returned: true, returned_date: '2026-10-01' });
eq('returned on the end date itself: was never overdue', letters(r), 'DDDSD');
r = lg({ end_date: '2026-10-01', returned: true });
eq('returned, day not recorded: judged by today', [letters(r), r.stations[4].docs[0].status], ['DDDDD', 'ไม่ได้บันทึกวันที่คืน']);
r = lg({ end_date: '2027-10-01', returned: true });
eq('returned, day not recorded, end date still far away', letters(r), 'DDSSD');
r = lg({ returned: true });
eq('returned with no dates at all', [letters(r), r.bucket], ['DDSSD', 'lg_back']);
r = lg({ end_date: '2020-01-01', returned: true, returned_date: '2020-02-01' });
eq('a returned letter is never late, however old', [r.late, r.flag], [null, null]);

// ---------- counts per station: every letter once, and the same numbers as the register
const rows = [
  {}, { start_date: '2026-06-01', end_date: '2027-06-01' }, { end_date: '2027-12-31' }, { start_date: '2026-06-01' },
  { end_date: '2027-01-15' }, { end_date: '2026-12-04' }, { end_date: '2024-01-01' }, { end_date: '2026-06-01', returned: true }, { returned: true },
].map(rec);
const counts = guaranteeCounts(rows.map(of));
eq('counts', counts, { lg_wait: 1, lg_active: 2, lg_soon: 1, lg_due: 2, lg_back: 2, no_end: 1 });
eq('counts add up to the number of letters', Object.values(counts).reduce((a, b) => a + b, 0), rows.length);
eq('in force + near the end = the letters the register calls active', counts.lg_active + counts.lg_soon, rows.filter(isActive).length);
eq('waiting to come back = late + expired more than a year', counts.lg_due, rows.filter((x) => x.st === 'late' || x.st === 'old').length);
eq('returned = status done', counts.lg_back, rows.filter((x) => x.st === 'done').length);

// ---------- the job line is untouched by the letter line
eq('job stations unchanged', [STATIONS.length, Object.keys(stationCounts([projectStations({ project: { status: 'planning' }, today: TODAY })])).length], [8, 11]);

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
