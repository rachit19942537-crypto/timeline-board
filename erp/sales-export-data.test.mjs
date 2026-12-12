import assert from 'node:assert/strict';
import { workbookBytes, workbookRows, exportFileName, printModel } from './sales-export-data.js';
import { cleanState, readViews, rememberView, renameView, removeView, viewsKey } from './modules/sales-views.js';

const rows = [
  { bill_year_be: 2568, company_code: 'SEI', dept: 'สำรวจ', job_no: 'J1', item: '=CMD()', status: 'รับเงินแล้ว', amount_before_vat: '100.50', amount_total: '107.54', amount_net: '100.50' },
  { bill_year_be: 2568, company_code: 'SWE', dept: 'แผนที่', job_no: '+A1', item: 'กล้อง', status: '@sum', amount_before_vat: '50', amount_total: '53.50', amount_net: '50' },
  { bill_year_be: 2567, company_code: 'SEI', dept: 'สำรวจ', job_no: '-1', item: 'รถ', status: 'เปิด', amount_before_vat: '10', amount_total: '10.70', amount_net: '10' },
];
const totals = { count: 3, totals: { amount_before_vat: '160.50', amount_total: '171.74', amount_net: '160.50' } };
const classify = (row) => ({ group: row.item === 'รถ' ? 'ยานพาหนะ' : 'เครื่องมือ', workKind: 'สำรวจ', brand: 'ACME' });

const model = workbookRows(rows, { bill_year_be: '2568', search: 'กล้อง' }, totals, classify);
assert.equal(model.filter, 'ตัวกรอง: bill_year_be 2568 · search กล้อง');
assert.ok(model.head.includes('กลุ่มสินค้า') && model.head.includes('ลักษณะงาน') && model.head.includes('ยี่ห้อ'));
assert.equal(model.data.length, 3);
assert.equal(model.data[0][6], 'เครื่องมือ');
assert.equal(model.total[0], 'รวม');
assert.equal(model.total[1], '3 รายการ');
assert.equal(model.total[9], '160.50');
assert.equal(model.total[10], '171.74');
assert.equal(model.total[11], '160.50');

const bytes = workbookBytes(rows, { company_code: 'SEI' }, totals, classify);
assert.equal(bytes[0], 0x50);
assert.equal(bytes[1], 0x4b);
const xml = new TextDecoder().decode(bytes);
assert.ok(xml.includes('กลุ่มสินค้า'));
assert.ok(xml.includes('ยานพาหนะ'));
assert.ok(!xml.includes('<f>') && !xml.includes('<f '));
assert.ok(xml.includes('<v>160.50</v>'));
assert.ok(xml.includes('<v>100.50</v>'));
assert.ok(xml.includes('=CMD()'));
assert.ok(xml.includes('+A1'));
assert.ok(xml.includes('@sum'));
assert.ok(xml.includes('-1'));
assert.equal(exportFileName(new Date('2026-12-12T08:00:00')), 'ยอดขาย-2026-12-12.xlsx');

const printed = printModel(rows, 'ปี 2568', totals, classify);
assert.equal(printed.cards[1].value, '160.50');
assert.equal(printed.groups[0].label, 'เครื่องมือ');
assert.equal(printed.groups.length, 2);
assert.equal(printed.companies[0].label, 'SEI');
assert.deepEqual(printed.years.map((row) => row.label), ['2567', '2568']);

assert.equal(viewsKey('user/1'), 'erp-sales-views:user1');
assert.deepEqual(readViews('not json'), []);
assert.deepEqual(readViews('{"name":"x"}'), []);
const pageState = {
  filters: { company_code: 'SEI', search: 'กล้อง' },
  excludeInternal: true,
  showBlank: false,
  dimension: 'group',
  remainder: { group: ['อื่น ๆ'] },
  departments: ['สำรวจ'],
  departmentLabel: 'สำรวจ',
  amount_before_vat: '999999.00',
};
const dirty = cleanState(pageState);
assert.equal(dirty.amount_before_vat, undefined);
assert.deepEqual(dirty.filters, { company_code: 'SEI', search: 'กล้อง' });
assert.deepEqual(dirty.remainder, { group: ['อื่น ๆ'] });
assert.equal(dirty.excludeInternal, true);
assert.deepEqual(dirty.departments, ['สำรวจ']);
let saved = rememberView([], 'มุมมอง ก', { search: 'กล้อง', amount_total: 50 });
assert.equal(saved.error, '');
assert.equal(saved.views[0].state.amount_total, undefined);
assert.equal(saved.views[0].state.search, 'กล้อง');
saved = rememberView(saved.views, 'มุมมอง ก', { search: 'รถ' });
assert.equal(saved.views.length, 1);
assert.equal(saved.views[0].state.search, 'รถ');
let pack = [];
for (let i = 0; i < 12; i++) pack = rememberView(pack, 'ชื่อ ' + i, { dept: String(i) }).views;
const full = rememberView(pack, 'ชื่อ ใหม่', { dept: 'x' });
assert.equal(full.error, 'full');
assert.equal(full.views.length, 12);
const renamed = renameView(pack, pack[0].id, 'ชื่อใหม่');
assert.equal(renamed.views[0].name, 'ชื่อใหม่');
assert.equal(removeView(pack, pack[0].id).length, 11);
const hostile = readViews(JSON.stringify([{ id: 'a', name: '<img src=x>', state: { search: '<b>', amount_net: '5' } }]));
assert.equal(hostile[0].name, '<img src=x>');
assert.equal(hostile[0].state.search, '<b>');
assert.equal(hostile[0].state.amount_net, undefined);

console.log('sales-export-data: ALL PASS');
