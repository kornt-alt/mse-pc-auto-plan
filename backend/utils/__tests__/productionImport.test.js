'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../productionImport');

const HEAD = ['DATE', 'MACHINE', 'C/O NO.', 'DUE DATE', 'ITEM NO.', "PLAN Q'TY", 'ACC OUTPUT', 'NG QTY', 'ACTUAL QTY', 'STEP'];
const row = (o) => ({ line: 1, date: '2026-12-01', machine: 'NL9', co: '5000000001', item: 'M', due: '', planQty: 10, acc: 0, ng: 0, actual: 0, step: '', ...o });
// flows: [[ [step, [machines]], ... ], ...]
const routingOf = (model, flows) => {
  const r = []; const m = [];
  flows.forEach((steps, f) => steps.forEach(([name, ms], i) => {
    r.push({ model, flow_index: f, step_index: i * 2, step_name: name }); // เว้นเลข = step_index จริงมีช่องว่าง
    ms.forEach((machine) => m.push({ model, flow_index: f, step_index: i * 2, machine }));
  }));
  return L.buildRouting(r, m);
};

test('parseSheet: วันที่จากเลข Excel, C/O เป็นข้อความ, ขาดคอลัมน์ = error', () => {
  const [r] = L.parseSheet([HEAD, [46357, 'NL9', 5003697376, null, 'kt1', 10, 0, null, 5, '1st'], [null, null]]);
  assert.deepEqual([r.date, r.co, r.item, r.actual, r.step, r.line], ['2026-12-01', '5003697376', 'KT1', 5, '1ST', 2]);
  assert.throws(() => L.parseSheet([['DATE']]), /ขาดคอลัมน์/);
});

test('mapSapOrder: รวม component, ตัด 0 นำหน้าเลข order, ไม่มี GR = ห้ามปิด', () => {
  const base = { OrderNumber: '005003697376', MaterialDescription: 'ELEMENT/KT1-3/CW/5', TotalOrderQuantity: 10, BasicFinishDate: '20261231' };
  const o = L.mapSapOrder('5003697376', [{ ...base, ComponentMaterial: 'A' }, { ...base, ComponentMaterial: 'B' }, { OrderNumber: '9' }]);
  assert.deepEqual([o.model, o.description, o.qty, o.due, o.material], ['KT1-3', 'ELEMENT CW/5', 10, '2026-12-31', 'A / B']);
  assert.equal(L.isFullyReceived(o), false);
  assert.equal(L.isFullyReceived({ ...o, received: 10 }), true);
  assert.equal(L.isFullyReceived({ ...o, received: 9 }), false);
  assert.equal(L.isFullyReceived({ ...o, qty: 0, received: 0 }), false);
  assert.equal(L.mapSapOrder('1', []), null);
});

test('NG สะสมซ้ำทุกแถว → หักครั้งเดียวจากแถวล่าสุด', () => {
  const s = L.splitNg([row({ line: 2, date: '2026-12-02', actual: 1, ng: 2 }), row({ line: 1, actual: 9, ng: 2 })]);
  assert.deepEqual(s.rows.map((r) => [r.okQty, r.ngQty]), [[8, 1], [0, 1]]);
  assert.equal(s.ngLeft, 0);
});

const R = routingOf('M', [
  [['CM1', ['CM1']], ['1ST', ['NL9']], ['2ND', ['NL9']], ['HEAT-TREATMENT', ['HEAT-TREATMENT']], ['3RD', ['MC9']], ['OQC', ['OQC']]],
]);
const resolve = (rows, qty = 10, routing = R) => L.resolveCo({ co: 'x', rows, order: { model: 'm', qty }, routing });

test('WIP: step ก่อนหน้าไม่มียอด → เริ่มที่ step ถัดไป ใช้ตำแหน่ง ไม่ใช่ step_index', () => {
  const r = resolve([row({ step: '2ND', actual: 10, acc: 10 })]);
  assert.equal(r.wip.start, 3);
  assert.deepEqual(L.wipValues(r), { flow: 0, start: 3, finish: '2026-12-01', machine: 'NL9' });
  assert.deepEqual(r.wip.skippedNoData, ['CM1', '1ST']);
});

test('WIP: ทำค้างอยู่ → เริ่มที่ step นั้น และมีวันจบเสมอ', () => {
  const r = resolve([row({ step: '3RD', machine: 'MC9', actual: 2, acc: 2 })]);
  assert.equal(r.wip.start, 4);
  assert.equal(r.wip.finishDate, '2026-12-01');
});

test('WIP: ยอดรวม NG ครบ = เสร็จ', () => {
  assert.equal(resolve([row({ step: '1ST', actual: 10, ng: 1, acc: 10 })]).wip.start, 2);
});

test('WIP: step ก่อนยอดน้อยกว่า step หลัง = ถือว่าผ่าน และรายงาน', () => {
  const r = resolve([row({ step: '1ST', actual: 3, acc: 3 }), row({ step: '2ND', actual: 8, acc: 8, date: '2026-12-05' })]);
  assert.equal(r.wip.startStep, '2ND');
  assert.deepEqual(r.wip.assumed, ['1ST']);
});

test('WIP: step สุดท้ายครบ = ไม่ชี้เกินจำนวน step', () => {
  const r = resolve([row({ step: 'OQC', machine: 'OQC', actual: 10, acc: 10 })]);
  assert.equal(r.wip.start, 5);
  assert.equal(r.wip.allDone, true);
});

test('step ชื่อซ้ำใน flow: เลือกตำแหน่งหลัง step ที่เริ่มก่อน', () => {
  const steps = ['HEAT', '1ST', 'HEAT', 'OQC'];
  const st = (first) => ({ total: 10, ng: 0, first, last: first, machine: 'X' });
  assert.equal(L.computeWip(steps, { HEAT: st('2026-12-01') }, 10).start, 1);
  const w = L.computeWip(steps, { '1ST': st('2026-12-01'), HEAT: st('2026-12-03') }, 10);
  assert.equal(w.start, 3);
  assert.deepEqual(w.repeated, ['HEAT']);
});

test('ชื่อเครื่องใน Excel → ชื่อในระบบ', () => {
  const r = resolve([row({ machine: 'BLACKENING', actual: 5 })], 10, routingOf('M', [[['BLACKENING', ['BLACKENING C.C.S', 'BLACKENING MSE']]]]));
  assert.deepEqual([r.records[0].machine, r.records[0].step], ['BLACKENING MSE', 'BLACKENING']);
});

test('STEP ว่าง → หาจากเครื่องใน flow ที่เลือก · หาไม่ได้ = ข้าม ไม่เดา', () => {
  const RR = routingOf('M', [
    [['2ND', ['MC9']], ['3RD/4TH', ['MC3']]],
    [['2ND', ['MC1']], ['5TH/6TH', ['MC3']]],
  ]);
  const r = resolve([row({ step: '2ND', machine: 'MC9', actual: 10 }), row({ machine: 'MC3', actual: 4 }), row({ machine: 'SG1', actual: 1 })], 10, RR);
  assert.equal(r.flow, 0);
  assert.deepEqual(r.records.map((x) => x.step), ['2ND', '3RD/4TH']);
  assert.equal(r.skipped.length, 1);
});

test('หลาย flow เสมอกัน → ตัวแรก + รายงาน tied · step ไม่อยู่ใน flow = ข้าม', () => {
  const f = [['1ST', ['NL9']], ['OQC', ['OQC']]];
  const r = resolve([row({ step: '1ST', actual: 1 }), row({ step: '4TH-5TH', actual: 7 })], 10, routingOf('M', [f, f]));
  assert.deepEqual([r.flow, r.tied], [0, [0, 1]]);
  assert.equal(r.skipped[0].actual, 7);
});

test('wipEditedByUser', () => {
  const db = { wip_flow_index: 0, wip_start_step_index: 0, wip_finish_date: null, wip_machine: '', flow_locked: false };
  const ours = { flow: 1, start: 2, finish: '2026-12-01', machine: 'NL9' };
  assert.equal(L.wipEditedByUser(db, null), false);
  assert.equal(L.wipEditedByUser(db, ours), true); // PC ล้าง WIP ที่เราตั้ง
  assert.equal(L.wipEditedByUser({ ...db, wip_flow_index: 1, wip_start_step_index: 2, wip_finish_date: '2026-12-01', wip_machine: 'NL9' }, ours), false);
  assert.equal(L.wipEditedByUser({ ...db, flow_locked: true }, null), true);
});

test("3RD ที่ MC3 → '3RD/4TH' และไม่ตกไป flow ที่มีชื่อ 3RD แต่คนละเครื่อง", () => {
  const RR = routingOf('M', [
    [['2ND', ['MC10']], ['3RD/4TH', ['MC3']], ['OQC', ['OQC']]],
    [['2ND', ['NL1']], ['3RD', ['MC11']], ['5TH/6TH', ['MC3']]],
  ]);
  const r = resolve([row({ step: '3RD', machine: 'MC3', actual: 4 })], 10, RR);
  assert.deepEqual([r.flow, r.tied, r.records[0].step], [0, [0], '3RD/4TH']);
  const exact = resolve([row({ step: '3RD', machine: 'MC11', actual: 4 })], 10, RR);
  assert.deepEqual([exact.flow, exact.records[0].step], [1, '3RD']);
});

test('wipFromRecords: คำนวณย้อนจากยอดใน DB ได้ WIP เท่ากับตอนนำเข้า', () => {
  const r = resolve([
    row({ step: '1ST', actual: 10, ng: 1, acc: 10 }),
    row({ line: 2, step: '2ND', actual: 9, acc: 9, date: '2026-12-03', machine: 'NL9' }),
  ]);
  const db = r.records.map((x) => ({ process_step: x.step, machine: x.machine, qty_ok: x.okQty, qty_ng: x.ngQty, working_date: x.date }));
  assert.deepEqual(L.wipFromRecords(db, { model: 'M', qty: 10 }, R), L.wipValues(r));
  assert.deepEqual(L.wipFromRecords([], { model: 'M', qty: 10 }, R), L.NO_WIP);
});
