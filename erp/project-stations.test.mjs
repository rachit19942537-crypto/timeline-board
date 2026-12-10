// Hand-worked cases for erp/project-stations.js. Run: node erp/project-stations.test.mjs
// One letter per station: D done, C current, N still ahead, S skipped. Add a case whenever a rule changes.
import { projectStations as PS, poStations as PO, stationCounts, thaiDate, deliverPhrase, STATIONS, projectStage, projectYear, stageRoute, stageFilter, STAGE_GROUPS, PROJECT_STAGES, DELIVER_WAITING } from './project-stations.js';
const TODAY = '2026-12-05';
let pass = 0, fail = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL ' + name + '\n   got  ' + a + '\n   want ' + b); } };
const letters = (r) => r.stations.map((s) => ({ done: 'D', current: 'C', next: 'N', skipped: 'S' })[s.state]).join('');
const job = (extra = {}) => PS({ project: { status: 'planning', created_at: '2026-12-01T03:00:00Z', start_date: '2026-11-25' }, today: TODAY, ...extra });
const Q = (status, more = {}) => ({ id: 'q1', doc_no: 'QTN69-001', doc_date: '2026-11-20', total: 107000, status, ...more });
const P = (status, more = {}) => ({ id: 'p1', doc_no: 'DPS69-152', doc_date: '2026-12-03', total: 5000, currency: 'THB', status, purchase_type: 'domestic', ...more });
const M = (seq, status, more = {}) => ({ id: 'm' + seq, seq, title: 'งวด ' + seq, amount: 50000, status, ...more });
const I = (status, more = {}) => ({ id: 'i1', doc_no: 'INV-2026-0001', doc_date: '2026-12-01', total: 107000, paid_amount: 0, status, ...more });
const active = { status: 'active', start_date: '2026-11-25' };

eq('station list', STATIONS.map((s) => s.name), ['เสนอราคา', 'ได้รับงาน', 'สั่งซื้อ/นำเข้า', 'รับของ', 'ส่งมอบงาน', 'วางบิล', 'รับเงินครบ', 'ปิดงาน']);
eq('thaiDate', [thaiDate('2026-12-03'), thaiDate('2026-01-31T10:00:00Z'), thaiDate(''), thaiDate(null)], ['3 ธ.ค. 2569', '31 ม.ค. 2569', '', '']);
eq('deliverPhrase', [deliverPhrase('2026-12-10'), deliverPhrase(''), deliverPhrase(null)], ['ส่งมอบแล้ว 10 ธ.ค. 2569', '', '']);

// ---------- a new job with nothing recorded
let r = job();
eq('new: states', letters(r), 'CNNNNNNN');
eq('new: label and text', [r.label, r.waiting, r.late, r.hold], ['ขั้นที่ 1 จาก 8: เสนอราคา', 'ยังไม่ได้ผูกใบเสนอราคากับโครงการนี้ · เปิดโครงการเมื่อ 1 ธ.ค. 2569', null, null]);

// ---------- quotation
r = job({ quotation: Q('draft') });
eq('draft quotation', [letters(r), r.waiting], ['CNNNNNNN', 'ใบเสนอราคา QTN69-001 ยังเป็นฉบับร่าง · ลงวันที่ 20 พ.ย. 2569']);
r = job({ quotation: Q('ready') });
eq('ready quotation is not yet quoted', [letters(r), r.waiting], ['CNNNNNNN', 'ใบเสนอราคา QTN69-001 ทำเสร็จแล้ว รอส่งลูกค้า · ลงวันที่ 20 พ.ย. 2569']);
r = job({ quotation: Q('sent', { valid_until: '2026-12-20' }) });
eq('quoted only', [letters(r), r.label, r.waiting, r.late], ['DCNNNNNN', 'ขั้นที่ 2 จาก 8: ได้รับงาน', 'รอลูกค้าตอบรับใบเสนอราคา QTN69-001 · เสนอเมื่อ 20 พ.ย. 2569', null]);
r = job({ quotation: Q('sent', { valid_until: '2026-11-30' }) });
eq('quoted, price validity passed', r.late, { days: 5, text: 'เลยวันยืนราคา 5 วัน' });
r = job({ quotation: Q('lost') });
eq('lost quotation', [letters(r), r.waiting], ['DCNNNNNN', 'ใบเสนอราคา QTN69-001 บันทึกว่าไม่ได้งาน และโครงการยังไม่เริ่ม']);

// ---------- won
r = job({ quotation: Q('won') });
eq('won by quotation', [letters(r), r.waiting], ['DDCNNNNN', 'ยังไม่มีใบสั่งซื้อของโครงการนี้ · เริ่มงานเมื่อ 25 พ.ย. 2569']);
r = PS({ project: active, quotation: Q('sent'), today: TODAY });
eq('won by project status', letters(r), 'DDCNNNNN');
r = PS({ project: active, today: TODAY });
eq('active job without a quotation: quote is skipped', [letters(r), r.stations[0].state], ['SDCNNNNN', 'skipped']);

// ---------- purchase orders
r = job({ quotation: Q('won'), orders: [P('draft')] });
eq('draft PO only', [letters(r), r.waiting, r.stations[2].started], ['DDCNNNNN', 'ใบสั่งซื้อ DPS69-152 ยังเป็นฉบับร่าง รอออกเอกสาร · ลงวันที่ 3 ธ.ค. 2569', true]);
r = job({ quotation: Q('won'), orders: [P('issued')] });
eq('PO issued', [letters(r), r.label, r.waiting, r.late], ['DDDCNNNN', 'ขั้นที่ 4 จาก 8: รับของ', 'รอรับของจาก PO DPS69-152 · สั่งเมื่อ 3 ธ.ค. 2569', null]);
r = job({ quotation: Q('won'), orders: [P('ordered', { expected_date: '2026-12-02' })] });
eq('PO late', r.late, { days: 3, text: 'เลยกำหนดรับของ 3 วัน' });
r = job({ quotation: Q('won'), orders: [P('received', { id: 'p0', doc_no: 'DPS69-150', doc_date: '2026-11-28' }), P('partial'), P('sent', { id: 'p2', doc_no: 'DPS69-153', doc_date: '2026-12-04' })] });
eq('partly received, several POs', [letters(r), r.waiting, r.stations[3].docs.length], ['DDDCNNNN', 'รอรับของจาก PO DPS69-152 (รับแล้วบางส่วน) และอีก 1 ใบ · สั่งเมื่อ 3 ธ.ค. 2569', 3]);
r = job({ quotation: Q('won'), orders: [P('sent', { purchase_type: 'import' })], shipments: [{ id: 's1', po_id: 'p1', ref_no: 'SH-2026-0006', status: 'in_transit', eta: '2026-12-10' }] });
eq('waiting text names the shipment', r.waiting, 'รอรับของจาก PO DPS69-152 · สั่งเมื่อ 3 ธ.ค. 2569 · รายการขนส่ง SH-2026-0006 กำลังขนส่ง ถึงประมาณ 10 ธ.ค. 2569');
r = job({ quotation: Q('won'), orders: [P('cancelled')] });
eq('a cancelled PO is not an order', letters(r), 'DDCNNNNN');
r = PS({ project: active, quotation: Q('won'), orders: [P('received')], today: TODAY });
eq('all received, no milestones yet', [letters(r), r.waiting], ['DDDDCNNN', DELIVER_WAITING]);
r = PS({ project: active, quotation: Q('won'), orders: [P('received')], milestones: [M(1, 'pending', { due_date: '2026-12-01' }), M(2, 'delivered')], invoices: [I('draft')], today: TODAY });
eq('switch off: milestone rows are ignored and deliver waits for the invoice', [letters(r), r.waiting, r.stations[4].docs, r.late], ['DDDDCNNN', DELIVER_WAITING, [], null]);
r = PS({ project: active, quotation: Q('won'), orders: [P('received')], milestones: [M(1, 'pending')], invoices: [I('issued')], today: TODAY });
eq('switch off: an issued invoice passes deliver, and the invoice station does not wait on milestones', [letters(r), r.currentKey, r.waiting.includes('งวด')], ['DDDDSDCN', 'paid', false]);
r = PS({ project: active, quotation: Q('won'), milestones: [M(1, 'paid')], invoices: [I('paid', { milestone_id: 'm1', paid_amount: 107000 })], today: TODAY });
eq('switch off: no purchase order, deliver is skipped once the invoice is paid', letters(r), 'DDSSSDDC');
r = PS({ project: { ...active, delivered_on: '2026-12-10' }, quotation: Q('won'), orders: [P('received')], today: TODAY });
eq('switch off: a saved delivery date passes deliver', [letters(r), r.currentKey, r.stations[4].note, r.stations[4].docs[0].date, r.waiting],
  ['DDDDDCNN', 'invoice', 'ส่งมอบแล้ว 10 ธ.ค. 2569', '2026-12-10', 'ยังไม่ได้ออกใบแจ้งหนี้']);
r = PS({ project: { ...active, delivered_on: '2026-12-10' }, quotation: Q('won'), orders: [P('received')], milestones: [M(1, 'pending')], invoices: [I('issued')], today: TODAY });
eq('switch off: a date keeps deliver done when an invoice is also issued', [letters(r), r.stations[4].note, r.currentKey],
  ['DDDDDDCN', 'ส่งมอบแล้ว 10 ธ.ค. 2569', 'paid']);
r = PS({ project: { ...active, delivered_on: '' }, quotation: Q('won'), orders: [P('received')], today: TODAY });
eq('switch off: an empty delivery date does not pass deliver', [letters(r), r.stations[4].note || ''], ['DDDDCNNN', '']);

// ---------- delivery (milestones switched on)
r = PS({ milestonesOn: true, project: active, quotation: Q('won'), orders: [P('received')], milestones: [M(2, 'pending', { due_date: '2026-12-20' }), M(1, 'pending', { due_date: '2026-12-01' })], today: TODAY });
eq('waiting for delivery', [letters(r), r.waiting, r.late], ['DDDDCNNN', 'รอส่งมอบงวดที่ 1: งวด 1 (เหลือ 2 งวด) · กำหนดส่ง 1 ธ.ค. 2569', { days: 4, text: 'เลยกำหนดส่งมอบ 4 วัน' }]);
r = PS({ milestonesOn: true, project: active, quotation: Q('won'), orders: [P('received')], today: TODAY });
eq('switched on, no milestones yet: still asks for a milestone', r.waiting, 'ยังไม่มีงวดงาน เพิ่มงวดงานเพื่อบันทึกการส่งมอบ');
r = PS({ milestonesOn: true, project: { ...active, delivered_on: '2026-12-10' }, quotation: Q('won'), orders: [P('received')], today: TODAY });
eq('switched on: a project delivery date does not replace milestones', [letters(r), r.waiting, r.stations[4].note || '', r.stations[4].docs],
  ['DDDDCNNN', 'ยังไม่มีงวดงาน เพิ่มงวดงานเพื่อบันทึกการส่งมอบ', '', []]);
r = PS({ milestonesOn: true, project: active, quotation: Q('won'), orders: [P('received')], milestones: [M(1, 'delivered', { delivered_date: '2026-12-02' }), M(2, 'delivered', { delivered_date: '2026-12-04' })], today: TODAY });
eq('delivered, not billed', [letters(r), r.waiting], ['DDDDDCNN', 'ส่งมอบงวดที่ 1 แล้ว รอวางบิล และอีก 1 งวด · ส่งมอบเมื่อ 2 ธ.ค. 2569']);
r = PS({ milestonesOn: true, project: active, quotation: Q('won'), orders: [P('received')], milestones: [M(1, 'delivered')], invoices: [I('draft')], today: TODAY });
eq('draft invoice does not bill', [letters(r), r.stations[5].started], ['DDDDDCNN', true]);

// ---------- invoices and money
const billed = { milestonesOn: true, project: active, quotation: Q('won'), orders: [P('received')], milestones: [M(1, 'invoiced')], today: TODAY };
r = PS({ ...billed, invoices: [I('issued', { milestone_id: 'm1', due_date: '2026-12-31' })] });
eq('invoiced', [letters(r), r.label, r.waiting, r.late], ['DDDDDDCN', 'ขั้นที่ 7 จาก 8: รับเงินครบ', 'รอรับเงินตามใบแจ้งหนี้ INV-2026-0001 · ค้าง 107,000.00 บาท · ครบกำหนด 31 ธ.ค. 2569', null]);
r = PS({ ...billed, invoices: [I('partial', { milestone_id: 'm1', paid_amount: 50000, due_date: '2026-11-25' }), I('issued', { id: 'i2', doc_no: 'INV-2026-0002', milestone_id: 'm1', due_date: '2026-12-30' })] });
eq('partly paid, several invoices, overdue', [letters(r), r.waiting, r.late], ['DDDDDDCN', 'รอรับเงินตามใบแจ้งหนี้ INV-2026-0001 และอีก 1 ใบ · ค้าง 57,000.00 บาท · ครบกำหนด 25 พ.ย. 2569', { days: 10, text: 'เกินกำหนดชำระ 10 วัน' }]);
r = PS({ ...billed, milestones: [M(1, 'invoiced'), M(2, 'delivered', { delivered_date: '2026-12-04' })], invoices: [I('paid', { milestone_id: 'm1', paid_amount: 107000 })] });
eq('one milestone still to bill: back at the invoice station, money has started', [letters(r), r.stations[6].started], ['DDDDDCNN', true]);
r = PS({ ...billed, milestones: [M(1, 'delivered')], invoices: [I('issued')] });
eq('invoice not tied to a milestone still counts as billed', letters(r), 'DDDDDDCN');
r = PS({ ...billed, milestones: [M(1, 'paid')], invoices: [I('paid', { milestone_id: 'm1', paid_amount: 107000 })], receipts: [{ id: 'r1', doc_no: 'RC-1', doc_date: '2026-12-04', amount: 107000 }] });
eq('paid, waiting to be closed', [letters(r), r.label, r.waiting], ['DDDDDDDC', 'ขั้นที่ 8 จาก 8: ปิดงาน', 'รับเงินครบแล้ว รอปิดงาน (เลือกขั้น “ปิดงาน”) · รับเงินล่าสุดเมื่อ 4 ธ.ค. 2569']);
r = PS({ ...billed, project: { status: 'done' }, milestones: [M(1, 'paid')], invoices: [I('paid', { milestone_id: 'm1', paid_amount: 107000 }), I('void', { id: 'i9', doc_no: 'INV-9' })] });
eq('closed', [letters(r), r.current, r.label, r.currentKey, r.waiting], ['DDDDDDDD', -1, 'ครบทุกขั้น: ปิดงาน', 'finished', '']);

// ---------- skipped steps and out-of-order work
r = PS({ milestonesOn: true, project: active, quotation: Q('won'), milestones: [M(1, 'paid')], invoices: [I('paid', { milestone_id: 'm1' })], today: TODAY });
eq('no PO needed: order and receive are skipped, not pending', letters(r), 'DDSSDDDC');
r = PS({ project: { status: 'done' }, today: TODAY });
eq('closed job with nothing recorded', letters(r), 'SDSSSSSD');
r = PS({ milestonesOn: true, project: active, quotation: Q('won'), orders: [P('ordered')], milestones: [M(1, 'invoiced')], invoices: [I('issued', { milestone_id: 'm1' })], today: TODAY });
eq('billed before the goods came: still at receive, later work shown as done', [letters(r), r.currentKey], ['DDDCDDNN', 'receive']);
r = PS({ milestonesOn: true, project: { status: 'done' }, quotation: Q('won'), milestones: [M(1, 'invoiced')], invoices: [I('issued', { milestone_id: 'm1', due_date: '2026-12-01' })], today: TODAY });
eq('marked done but money still open: the strip says so', [letters(r), r.currentKey, r.late], ['DDSSDDCD', 'paid', { days: 4, text: 'เกินกำหนดชำระ 4 วัน' }]);

// ---------- stopped jobs
r = PS({ project: { status: 'on_hold' }, quotation: Q('won'), orders: [P('ordered', { expected_date: '2026-12-01' })], today: TODAY });
eq('on hold', [letters(r), r.hold, r.holdLabel, r.label, r.waiting, r.late], ['DDDCNNNN', 'on_hold', 'พักไว้', 'พักไว้ · หยุดที่ขั้นที่ 4 จาก 8: รับของ', 'โครงการพักไว้ · ค้างอยู่ที่ขั้น “รับของ”', null]);
r = PS({ project: { status: 'cancelled' }, quotation: Q('sent'), today: TODAY });
eq('cancelled', [letters(r), r.hold, r.label], ['DCNNNNNN', 'cancelled', 'ยกเลิก · หยุดที่ขั้นที่ 2 จาก 8: ได้รับงาน']);

// ---------- counts per station
eq('counts', stationCounts([job(), job({ quotation: Q('sent') }), PS({ project: { status: 'done' }, today: TODAY }), PS({ project: { status: 'cancelled' }, today: TODAY }), PS({ project: { status: 'on_hold' }, today: TODAY }), job()]),
  { quote: 2, won: 1, order: 0, receive: 0, deliver: 0, invoice: 0, paid: 0, closed: 0, finished: 1, on_hold: 1, cancelled: 1 });

// ---------- the outcome of the offer or tender recorded on the job (project.bid_result)
const bidJob = (bid_result, more = {}, extra = {}) => PS({ project: { status: bid_result === 'won' ? 'planning' : 'cancelled', bid_result, created_at: '2026-12-01T03:00:00Z', ...more }, today: TODAY, ...extra });
r = bidJob('won');
eq('bid won, nothing else recorded: waits at the order station', [letters(r), r.label, r.waiting, r.hold], ['DDCNNNNN', 'ขั้นที่ 3 จาก 8: สั่งซื้อ/นำเข้า', 'ยังไม่มีใบสั่งซื้อของโครงการนี้', null]);
r = bidJob('won', {}, { quotation: Q('draft') });
eq('bid won with a draft quotation: the win is the proof', letters(r), 'DDCNNNNN');
r = bidJob('won', { status: 'active' }, { orders: [P('sent')] });
eq('bid won and ordered: goes on like any job', [letters(r), r.currentKey], ['DDDCNNNN', 'receive']);
r = bidJob('won', { status: 'on_hold' });
eq('bid won, on hold: an ordinary stop', [letters(r), r.hold, r.label], ['DDCNNNNN', 'on_hold', 'พักไว้ · หยุดที่ขั้นที่ 3 จาก 8: สั่งซื้อ/นำเข้า']);
r = bidJob('lost', { winner: 'XYZ CO' });
eq('bid lost: ends at the first station', [letters(r), r.hold, r.holdLabel, r.label, r.waiting, r.late, r.currentKey],
  ['CNNNNNNN', 'lost', 'ไม่ได้งาน', 'ไม่ได้งาน · จบที่ขั้นที่ 1 จาก 8: เสนอราคา', 'เสนอราคาแล้วแต่ไม่ได้งานนี้ · ผู้ได้งาน: XYZ CO · งานจบที่ขั้น “เสนอราคา”', null, 'quote']);
r = bidJob('not_joined');
eq('bid not joined: ends at the first station', [letters(r), r.hold, r.holdLabel, r.label, r.waiting],
  ['CNNNNNNN', 'not_joined', 'ไม่ได้เข้าร่วม', 'ไม่ได้เข้าร่วม · จบที่ขั้นที่ 1 จาก 8: เสนอราคา', 'ไม่ได้เข้าร่วมเสนอราคางานนี้ · งานจบที่ขั้น “เสนอราคา”']);
r = bidJob('lost', {}, { quotation: Q('sent', { valid_until: '2026-11-30' }), orders: [P('sent', { expected_date: '2026-12-01' })] });
eq('bid lost with documents: still ends at the first station, nothing is late, documents stay listed', [letters(r), r.late, r.stations[0].docs.length, r.stations[2].docs.length, r.stations.some((s) => s.started)],
  ['CNNNNNNN', null, 1, 1, false]);
eq('a job without a recorded outcome is unchanged by the new field', [letters(PS({ project: { status: 'cancelled', bid_result: null }, quotation: Q('sent'), today: TODAY })), PS({ project: { status: 'cancelled', bid_result: '' }, today: TODAY }).hold], ['DCNNNNNN', 'cancelled']);
eq('counts with jobs that were not won', stationCounts([bidJob('won'), bidJob('lost'), bidJob('lost'), bidJob('not_joined'), PS({ project: { status: 'cancelled' }, today: TODAY })]),
  { quote: 0, won: 0, order: 1, receive: 0, deliver: 0, invoice: 0, paid: 0, closed: 0, finished: 0, on_hold: 0, cancelled: 1, lost: 2, not_joined: 1 });

// ---------- purchase orders on their own
const po = (status, more = {}, shipments = []) => PO({ order: { doc_date: '2026-12-03', status, purchase_type: 'domestic', ...more }, shipments, today: TODAY });
eq('PO names', [po('draft').stations.map((s) => s.name), po('draft', { purchase_type: 'import' }).stations.map((s) => s.name)],
  [['ร่าง', 'ออกใบสั่งซื้อ', 'ส่งผู้ขาย', 'รับของครบ'], ['ร่าง', 'ออกใบสั่งซื้อ', 'ส่งผู้ขาย', 'ขนส่ง', 'ศุลกากร', 'รับของครบ']]);
eq('PO draft', [letters(po('draft')), po('draft').label, po('draft').waiting], ['DCNN', 'ขั้นที่ 2 จาก 4: ออกใบสั่งซื้อ', 'ยังเป็นฉบับร่าง รอออกใบสั่งซื้อ · ลงวันที่ 3 ธ.ค. 2569']);
eq('PO issued', [letters(po('issued')), po('issued').waiting], ['DDCN', 'ออกใบสั่งซื้อแล้ว รอส่งให้ผู้ขาย · ลงวันที่ 3 ธ.ค. 2569']);
eq('PO sent and ordered are the same station', [letters(po('sent')), letters(po('ordered')), po('sent').waiting], ['DDDC', 'DDDC', 'รอรับของจากผู้ขาย · สั่งเมื่อ 3 ธ.ค. 2569']);
eq('PO partial, late', [letters(po('partial', { expected_date: '2026-12-01' })), po('partial', { expected_date: '2026-12-01' }).waiting, po('partial', { expected_date: '2026-12-01' }).late],
  ['DDDC', 'รับของแล้วบางส่วน รอส่วนที่เหลือ · สั่งเมื่อ 3 ธ.ค. 2569 · กำหนดรับ 1 ธ.ค. 2569', { days: 4, text: 'เลยกำหนดรับของ 4 วัน' }]);
eq('PO received', [letters(po('received')), po('received').label, po('received').current], ['DDDD', 'ครบทุกขั้น: รับของครบแล้ว', -1]);
eq('PO cancelled', [letters(po('cancelled')), po('cancelled').hold, po('cancelled').label, po('cancelled').current], ['DNNN', 'cancelled', 'ใบสั่งซื้อถูกยกเลิก', -1]);
const imp = { purchase_type: 'import' };
eq('import, no shipment yet', [letters(po('sent', imp)), po('sent', imp).waiting], ['DDDCNN', 'ส่งผู้ขายแล้ว ยังไม่มีรายการขนส่ง · สั่งเมื่อ 3 ธ.ค. 2569']);
eq('import in transit', [letters(po('sent', imp, [{ ref_no: 'SH-1', status: 'in_transit', eta: '2026-12-10' }])), po('sent', imp, [{ ref_no: 'SH-1', status: 'in_transit', eta: '2026-12-10' }]).waiting], ['DDDCNN', 'รายการขนส่ง SH-1 กำลังขนส่ง · ถึงประมาณ 10 ธ.ค. 2569']);
eq('import at customs', letters(po('sent', imp, [{ ref_no: 'SH-1', status: 'customs' }])), 'DDDDCN');
eq('import arrived', letters(po('sent', imp, [{ ref_no: 'SH-1', status: 'arrived' }])), 'DDDDDC');
eq('import received without a shipment record: transport is skipped', letters(po('received', imp)), 'DDDSSD');
eq('a cancelled shipment is ignored', letters(po('sent', imp, [{ ref_no: 'SH-1', status: 'cancelled' }])), 'DDDCNN');

// ---------- jobs imported from the "งานงบ" sheet (project.sheet_stage, migration 0038): the sheet proves stations without documents
const sheetJob = (stage, status, bid, extra = {}) => PS({ project: { status, bid_result: bid, sheet_stage: stage, created_at: '2026-12-01T03:00:00Z' }, today: TODAY, ...extra });
const sheetOnly = (r) => r.stations.filter((s) => s.bySheet).map((s) => s.key);
r = sheetJob('not_submitted', 'planning', null);
eq('sheet: not submitted', [letters(r), r.label, r.waiting, sheetOnly(r)], ['CNNNNNNN', 'ขั้นที่ 1 จาก 8: เสนอราคา', 'ตามชีตงานงบ: ยังไม่ยื่น · ยังไม่ได้ผูกใบเสนอราคากับโครงการนี้ · เปิดโครงการเมื่อ 1 ธ.ค. 2569', []]);
eq('sheet: to submit', [letters(sheetJob('to_submit', 'planning', null)), sheetJob('to_submit', 'planning', null).waiting.split(' · ')[0]], ['CNNNNNNN', 'ตามชีตงานงบ: รอยื่นงาน']);
r = sheetJob('awaiting_result', 'planning', null);
eq('sheet: awaiting the result', [letters(r), r.label, r.waiting, sheetOnly(r), r.stations[0].docs], ['DCNNNNNN', 'ขั้นที่ 2 จาก 8: ได้รับงาน', 'ตามชีตงานงบ: รอประกาศผล · รอยืนยันว่าได้รับงาน', ['quote'],
  [{ kind: 'sheet', no: 'ตามชีตงานงบ: รอประกาศผล', status: 'นำเข้าจากชีต ไม่มีเอกสารของขั้นนี้ในระบบ' }]]);
r = sheetJob('awaiting_delivery', 'active', 'won');
eq('sheet: awaiting delivery (won is proven by the project itself)', [letters(r), r.waiting, sheetOnly(r)], ['DDCNNNNN', 'ตามชีตงานงบ: รอส่งของ · ยังไม่มีใบสั่งซื้อของโครงการนี้', []]);
r = sheetJob('delivered', 'active', 'won');
eq('sheet: delivered, nothing bought in the ERP', [letters(r), r.label, r.waiting, sheetOnly(r)], ['DDSSDCNN', 'ขั้นที่ 6 จาก 8: วางบิล', 'ตามชีตงานงบ: ส่งของแล้ว · ยังไม่ได้ออกใบแจ้งหนี้', ['deliver']]);
r = sheetJob('delivered', 'active', 'won', { orders: [P('sent')] });
eq('sheet: delivered, but an order of the ERP still waits for goods', [letters(r), r.currentKey], ['DDDCDNNN', 'receive']);
r = sheetJob('delivered', 'active', 'won', { milestones: [M(1, 'pending')] });
eq('switch off: the sheet still proves delivery, and a pending milestone is not listed', [letters(r), sheetOnly(r), r.stations[4].docs.map((d) => d.kind)], ['DDSSDCNN', ['deliver'], ['sheet']]);
r = sheetJob('delivered', 'active', 'won', { milestonesOn: true, milestones: [M(1, 'pending')] });
eq('sheet: delivered wins over a pending milestone of the ERP', [letters(r), sheetOnly(r), r.stations[4].docs.length], ['DDSSDCNN', ['deliver'], 2]);
r = sheetJob('paid', 'done', 'won');
eq('sheet: paid and closed', [letters(r), r.label, r.waiting, r.current, sheetOnly(r)], ['DDSSDDDD', 'ครบทุกขั้น: ปิดงาน', 'ตามชีตงานงบ: รับเงินแล้ว', -1, ['deliver', 'invoice', 'paid']]);
r = sheetJob('paid', 'active', 'won');
eq('sheet: paid, project still open', [letters(r), r.currentKey, r.waiting], ['DDSSDDDC', 'closed', 'ตามชีตงานงบ: รับเงินแล้ว · รับเงินครบแล้ว รอปิดงาน (เลือกขั้น “ปิดงาน”)']);
r = sheetJob('paid', 'done', 'won', { invoices: [I('issued')] });
eq('sheet: paid, an invoice of the ERP is unpaid: the sheet still proves the station', [letters(r), sheetOnly(r)], ['DDSSDDDD', ['deliver', 'paid']]);
eq('sheet: a job marked lost ends at the first station', [letters(sheetJob('delivered', 'cancelled', 'lost')), sheetOnly(sheetJob('delivered', 'cancelled', 'lost')), sheetJob('delivered', 'cancelled', 'lost').waiting.includes('ชีต')], ['CNNNNNNN', [], false]);
r = sheetJob('delivered', 'on_hold', 'won');
eq('sheet: on hold', [letters(r), r.hold, r.waiting], ['DDSSDCNN', 'on_hold', 'โครงการพักไว้ · ค้างอยู่ที่ขั้น “วางบิล” · ตามชีตงานงบ: ส่งของแล้ว']);
eq('sheet: an unknown stage is ignored', [letters(sheetJob('whatever', 'planning', null)), sheetJob('whatever', 'planning', null).sheetLabel], ['CNNNNNNN', '']);
eq('sheet: the word of the sheet for lists', [sheetJob('delivered', 'active', 'won').sheetLabel, sheetJob('delivered', 'cancelled', 'lost').sheetLabel, job().sheetLabel], ['ส่งของแล้ว', '', '']);
eq('sheet: counts', stationCounts([sheetJob('not_submitted', 'planning', null), sheetJob('awaiting_result', 'planning', null), sheetJob('awaiting_delivery', 'active', 'won'), sheetJob('delivered', 'active', 'won'), sheetJob('paid', 'done', 'won')]),
  { quote: 1, won: 1, order: 1, receive: 0, deliver: 0, invoice: 1, paid: 0, closed: 0, finished: 1, on_hold: 0, cancelled: 0 });

// ---------- one stage per project, for summaries and the filter of the project list
const stageOf = (status, bid, sheet) => { const s = projectStage({ status, bid_result: bid, sheet_stage: sheet }); return s.key + '/' + s.group; };
eq('stage: jobs of the sheet keep the state of the sheet', [stageOf('planning', null, 'not_submitted'), stageOf('planning', null, 'to_submit'), stageOf('planning', null, 'awaiting_result'), stageOf('active', 'won', 'awaiting_delivery'), stageOf('active', 'won', 'delivered'), stageOf('done', 'won', 'paid')],
  ['not_submitted/pipeline', 'to_submit/pipeline', 'awaiting_result/pipeline', 'awaiting_delivery/won', 'delivered/won', 'paid/paid']);
eq('stage: a project of the ERP gets the nearest one and is never "paid"', [stageOf('planning', null), stageOf('on_hold', null), stageOf('planning', 'won'), stageOf('active', null), stageOf('on_hold', 'won'), stageOf('done', 'won'), stageOf('done', null), stageOf(undefined, undefined)],
  ['pending/pipeline', 'pending/pipeline', 'in_progress/won', 'in_progress/won', 'in_progress/won', 'closed/closed', 'closed/closed', 'pending/pipeline']);
eq('stage: lost, not joined and cancelled are stopped, whatever the sheet said', [stageOf('cancelled', 'lost', 'paid'), stageOf('cancelled', 'not_joined'), stageOf('cancelled', null, 'delivered'), stageOf('cancelled', 'won')], ['stopped/stopped', 'stopped/stopped', 'stopped/stopped', 'stopped/stopped']);
eq('stage: an unknown sheet stage falls back to the status', stageOf('active', 'won', 'whatever'), 'in_progress/won');
eq('stage: every stage belongs to a group that is drawn, or is stopped', PROJECT_STAGES.every((s) => s.group === 'stopped' || STAGE_GROUPS.some((g) => g.key === s.group)), true);
eq('project year', [projectYear({ fiscal_year: 69 }), projectYear({ fiscal_year: null, fiscal_year_label: '70 / งบกองทุน' }), projectYear({ fiscal_year_label: '' }), projectYear({}), projectYear({ fiscal_year: '68' }), projectYear({ fiscal_year: 2570 }), projectYear({ fiscal_year_label: '2569 / งบกองทุน' })], [69, 70, null, null, 68, 70, 69]);
eq('stage route', [stageRoute(), stageRoute({ year: 69, group: 'paid' }), stageRoute({ year: 'none', group: 'won' }), stageRoute({ stage: 'delivered' }), stageRoute({ year: 70 })],
  ['projects/list', 'projects/list/filter/year=69/group=paid', 'projects/list/filter/year=none/group=won', 'projects/list/filter/stage=delivered', 'projects/list/filter/year=70']);
const flt = (params) => stageFilter(params);
eq('stage filter: not a filter address', [flt([]), flt(['some-project-id']), flt(['filter']), flt(['filter', 'year=abc']), flt(['filter', 'group=nothing', 'stage=nothing'])], [null, null, null, null, null]);
const sample = [{ id: 1, status: 'done', bid_result: 'won', sheet_stage: 'paid', fiscal_year: 69 }, { id: 2, status: 'active', bid_result: 'won', sheet_stage: 'delivered', fiscal_year: 69 },
  { id: 3, status: 'planning', sheet_stage: 'not_submitted', fiscal_year: 70 }, { id: 4, status: 'planning', bid_result: 'won' }, { id: 5, status: 'cancelled', bid_result: 'lost', fiscal_year: 69 }];
const pick = (params) => { const f = flt(params); return [f.label, sample.filter(f.test).map((r) => r.id)]; };
eq('stage filter: year and group', pick(['filter', 'year=69', 'group=paid']), ['ปีงบ 69 · รับเงินแล้ว', [1]]);
eq('stage filter: year only', pick(['filter', 'year=69']), ['ปีงบ 69', [1, 2, 5]]);
eq('stage filter: no year', pick(['filter', 'year=none', 'group=won']), ['ไม่ระบุปีงบ · ได้งาน รอส่ง/รอเก็บเงิน', [4]]);
eq('stage filter: one stage', pick(['filter', 'stage=delivered']), ['ส่งของแล้ว', [2]]);
eq('stage filter: stopped', pick(['filter', 'stage=stopped']), ['ไม่ได้งาน/ยกเลิก', [5]]);
eq('stage filter: what a route says is what the filter reads', pick(stageRoute({ year: 70, group: 'pipeline' }).split('/').slice(2)), ['ปีงบ 70 · ยังไม่ได้งาน', [3]]);


// ---------- the project list: badge, amount label, order, totals for jobs of the sheet
{
  const { sheetBadge, budgetOnly, amountLabel, openFirst, stageOptions, listTotals } = await import('./project-stations.js');
  const P = (id, more) => ({ id, status: 'planning', contract_value: 100, ...more });
  const rows = [
    P('paid', { status: 'done', bid_result: 'won', sheet_stage: 'paid', contract_value: 1000.1 }),
    P('erp-plan'),
    P('wait', { sheet_stage: 'awaiting_result', contract_value: 250.25 }),
    P('lost', { status: 'cancelled', bid_result: 'lost', sheet_stage: 'awaiting_result' }),
    P('deliver', { status: 'active', bid_result: 'won', sheet_stage: 'delivered', contract_value: 0.2 }),
    P('send', { status: 'active', bid_result: 'won', sheet_stage: 'awaiting_delivery' }),
    P('erp-done', { status: 'done' }),
    P('new', { sheet_stage: 'not_submitted', contract_value: null }),
  ];
  eq('sheetBadge: the word of the sheet; none for other projects and stopped jobs', rows.map(sheetBadge),
    [['รับเงินแล้ว', 'green'], null, ['รอประกาศผล', 'amber'], null, ['ส่งของแล้ว', 'blue'], ['รอส่งของ', 'blue'], null, ['ยังไม่ยื่น', 'amber']]);
  eq('budgetOnly and the amount label', [rows.map(budgetOnly), amountLabel(rows[2]), amountLabel(rows[0]), amountLabel(rows[1]), amountLabel(null)],
    [[false, false, true, false, false, false, false, true], 'งบประมาณ', 'มูลค่าสัญญา', 'มูลค่าสัญญา', 'มูลค่าสัญญา']);
  eq('openFirst: open work first, given order kept inside a group', openFirst(rows).map((r) => r.id), ['erp-plan', 'wait', 'new', 'send', 'deliver', 'paid', 'erp-done', 'lost']);
  eq('stageOptions', stageOptions(rows).map((o) => [o.value, o.label, o.count]),
    [['not_submitted', 'ยังไม่ยื่น', 1], ['awaiting_result', 'รอประกาศผล', 1], ['pending', 'รอผล', 1], ['awaiting_delivery', 'รอส่งของ', 1], ['delivered', 'ส่งของแล้ว', 1], ['paid', 'รับเงินแล้ว', 1], ['closed', 'ปิดงานแล้ว', 1], ['stopped', 'ไม่ได้งาน/ยกเลิก', 1]]);
  eq('listTotals: what we have and the budgets still waiting', listTotals(rows), { won: 1300.3, wonCount: 5, waiting: 250.25, waitingCount: 2, stopped: 1 });
  eq('listTotals: nothing', listTotals([]), { won: 0, wonCount: 0, waiting: 0, waitingCount: 0, stopped: 0 });
}

// ---------- who a job is for, and the list filter by customer
{
  const { customerOf, stageFilter: sf, stageRoute: sr } = await import('./project-stations.js');
  eq('customerOf', [customerOf({ customer_id: 7, customer: { name: ' ก  ข ' }, dept_code: 'rid' }), customerOf({ customer_id: 'u-1' }), customerOf({ dept_code: ' rid ', dept_name: 'กอง' }),
    customerOf({ dept_code: ' ', dept_name: ' กอง  แผน ' }), customerOf({}), customerOf(null)],
  [{ kind: 'customer', key: '7', label: 'ก ข' }, { kind: 'customer', key: 'u-1', label: 'ลูกค้า (ไม่มีชื่อ)' }, { kind: 'dept', key: 'RID', label: 'RID' },
    { kind: 'division', key: 'กอง แผน', label: 'กอง แผน' }, { kind: 'none', key: '', label: 'ไม่ระบุลูกค้า' }, { kind: 'none', key: '', label: 'ไม่ระบุลูกค้า' }]);
  const rows = [
    { id: 1, customer_id: 7, dept_code: 'RID', fiscal_year: 69, status: 'active' }, { id: 2, dept_code: 'rid', fiscal_year: 69, status: 'active' },
    { id: 3, dept_code: 'RID', fiscal_year: 70, status: 'active' }, { id: 4, dept_code: 'RID', fiscal_year: 69, status: 'cancelled', bid_result: 'lost' },
    { id: 5, dept_name: 'กอง ก/ข', fiscal_year: 69, status: 'active' }, { id: 6, fiscal_year: 69, status: 'active' },
  ];
  const pick = (route, opts) => { const f = sf(route.split('/').slice(2), opts); return [f.label, rows.filter(f.test).map((r) => r.id)]; };
  eq('filter by department and year, live jobs only', pick(sr({ year: 69, who: customerOf(rows[1]), live: true })), ['ปีงบ 69 · RID · ไม่รวมงานที่ไม่ได้/ยกเลิก', [2]]);
  eq('filter by department, every year, stopped jobs too', pick(sr({ who: customerOf(rows[1]) })), ['RID', [2, 3, 4]]);
  eq('filter by linked customer: the name comes from the caller', [pick(sr({ who: customerOf(rows[0]) }), { customerName: (id) => (id === '7' ? 'บริษัท ก' : '') }), pick(sr({ who: customerOf(rows[0]) }))],
    [['ลูกค้า บริษัท ก', [1]], ['ลูกค้า ที่เลือก', [1]]]);
  eq('filter by division with a slash in its name survives the address', [sr({ who: customerOf(rows[4]) }).split('/').length, pick(sr({ who: customerOf(rows[4]) }))], [4, ['กอง ก/ข', [5]]]);
  eq('filter: nobody', pick(sr({ year: 69, who: customerOf(rows[5]), live: true })), ['ปีงบ 69 · ไม่ระบุลูกค้า · ไม่รวมงานที่ไม่ได้/ยกเลิก', [6]]);
  eq('filter: an address the browser encoded again', (() => { const f = sf(['filter', 'who=dept:' + encodeURIComponent(encodeURIComponent('กรม ก'))]); return [f.who, f.label]; })(), [{ kind: 'dept', key: 'กรม ก' }, 'กรม ก']);
  eq('filter: a bad who is ignored', [sf(['filter', 'who=x:1']), sf(['filter', 'who=dept:'])], [null, null]);
}

// A hand-set step. Null keeps today's station. Papers can pull the badge forward. Status and bid cannot.
const manualJob = (manual, extra = {}) => PS({ project: { status: 'active', bid_result: 'won', manual_stage: manual, start_date: '2026-11-25' }, today: TODAY, ...extra });
r = manualJob(null);
eq('manual null: an active won job still waits at the order step', [letters(r), r.currentKey], ['DDCNNNNN', 'order']);
r = manualJob('won');
eq('manual won: the badge stays on ได้รับงาน when nothing is ordered', [letters(r), r.currentKey, r.stations.filter((s) => s.byManual).map((s) => s.key)], ['DCNNNNNN', 'won', ['quote']]);
r = manualJob('deliver');
eq('manual deliver: jumped steps are marked by hand, not as documents', [letters(r), r.currentKey, r.stations.filter((s) => s.byManual).map((s) => s.key)], ['DDDDCNNN', 'deliver', ['quote', 'won', 'order', 'receive']]);
r = manualJob('quote', { orders: [P('issued')] });
eq('paper ahead of the hand-set step: the badge stays with the paper', [r.currentKey, r.paperKey, r.stations.filter((s) => s.byManual).map((s) => s.key)], ['receive', 'receive', ['quote', 'won']]);
r = PS({ project: { status: 'done', manual_stage: 'closed' }, today: TODAY });
eq('manual closed with status done is the finished chip, not a step still open', [r.currentKey, r.currentName], ['finished', 'ปิดงาน']);
r = PS({ project: { status: 'done', manual_stage: 'deliver' }, today: TODAY });
eq('status done does not jump past a hand-set step before ปิดงาน', [r.currentKey, r.stations.find((s) => s.key === 'closed').state], ['deliver', 'next']);

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
