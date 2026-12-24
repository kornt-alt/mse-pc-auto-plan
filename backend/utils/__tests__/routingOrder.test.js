// Tests สำหรับ utils/routingOrder.js — payload ของ POST /api/routing_config/reorder
const { test } = require('node:test');
const assert = require('node:assert');
const { sortedIndicesFromRows, parseReorder, planReorder, remapWip } = require('../routingOrder');

const rows = (flow, list) => list.map(([s, n]) => ({ flow_index: flow, step_index: s, step_name: n }));
const flow = (flowIndex, list) => ({ flowIndex, steps: list.map(([stepIndex, stepName]) => ({ stepIndex, stepName })) });
const A = [0, 'A']; const B = [1, 'B']; const C = [3, 'C']; const D = [7, 'D'];

test('sortedIndicesFromRows: เรียงตัวเลขจริง ตัด NULL และค่าซ้ำ', () => {
  assert.deepStrictEqual(sortedIndicesFromRows([{ x: 10 }, { x: 2 }, { x: null }, { x: 'y' }, { x: 2 }, { x: 0 }], 'x'), [0, 2, 10]);
  assert.deepStrictEqual(sortedIndicesFromRows(null, 'x'), []);
});

test('parseReorder: รับเลขเป็น string · ปฏิเสธ body ที่ไม่ครบ', () => {
  const ok = parseReorder({ model: ' M ', flows: [{ flow_index: '0', steps: [{ step_index: '1', step_name: ' A ' }] }] });
  assert.deepStrictEqual(ok.value, { model: 'M', flows: [{ flowIndex: 0, steps: [{ stepIndex: 1, stepName: 'A' }] }] });
  for (const bad of [null, {}, { model: 'M' }, { model: 'M', flows: [] }, { model: 'M', flows: [{ flow_index: null, steps: [] }] },
    { model: 'M', flows: [{ flow_index: 0, steps: [{ step_index: null }] }] }, { model: 'M', flows: [{ flow_index: 0 }] }]) {
    const r = parseReorder(bad);
    assert.strictEqual(r.ok, false);
    assert.ok(r.error);
  }
});

test('planReorder: แจกเลขชุดเดิมที่กระโดดตามลำดับใหม่ ไม่สร้างเลขใหม่', () => {
  const p = planReorder([flow(0, [D, A, B, C])], rows(0, [A, B, C, D]));
  assert.deepStrictEqual(p.stepMoves, [
    { flow: 0, from: 7, to: 0 }, { flow: 0, from: 0, to: 1 }, { flow: 0, from: 1, to: 3 }, { flow: 0, from: 3, to: 7 },
  ]);
  assert.deepStrictEqual(p.flowMoves, []);
});

test('planReorder: สลับ flow ที่เลขไม่ต่อเนื่อง', () => {
  const p = planReorder([flow(2, [A]), flow(0, [A, B])], [...rows(0, [A, B]), ...rows(2, [A])]);
  assert.deepStrictEqual(p.flowMoves, [{ from: 2, to: 0 }, { from: 0, to: 2 }]);
  assert.deepStrictEqual(p.stepMoves, []);
});

test('planReorder: ข้อมูลไม่ตรงกับ DB (หาย/เพิ่ม/เปลี่ยนชื่อ/ซ้ำ) → ไม่ยอมเขียน', () => {
  const db = rows(0, [A, B]);
  for (const f of [[flow(0, [A])], [flow(0, [A, B, C])], [flow(0, [A, [1, 'X']])], [flow(0, [A, A])], [flow(1, [A, B])],
    [flow(0, [A, B]), flow(0, [A, B])]]) assert.strictEqual(planReorder(f, db).stale, true);
  assert.match(planReorder([flow(0, [A, B])], [...db, ...rows(0, [B])]).error, /ซ้ำ/);
});

test('remapWip: จุดเริ่มเป็นขั้นแรกสุดที่ยังไม่ทำ — ไม่ข้ามขั้นที่ลากขึ้นมาก่อน', () => {
  const db = rows(0, [A, B, C, D]);
  const map = (o) => planReorder([flow(0, o)], db).flowMap;
  const wip = { wip_flow_index: 0, wip_start_step_index: 2 }; // ทำ A,B แล้ว เหลือ C,D
  assert.strictEqual(remapWip(wip, map([B, A, C, D])), null); // สลับของที่ทำแล้ว ไม่กระทบ
  assert.strictEqual(remapWip(wip, map([A, B, D, C])), null); // ตำแหน่ง 2 กลายเป็น D เอง = เริ่มที่ D ไม่ข้าม D
  const early = remapWip(wip, map([A, C, B, D]));
  assert.deepStrictEqual([early.start, early.from_step, early.to_step, early.redo], [1, 'C', 'C', ['B']]);
  assert.strictEqual(remapWip({ ...wip, wip_start_step_index: 1 }, map([A, D, B, C])), null); // เริ่มที่ D ตำแหน่งเดิม
  const zero = remapWip(wip, map([C, A, B, D]));
  assert.deepStrictEqual([zero.start, zero.clear, zero.lock], [0, true, true]);
});

test('remapWip: ย้าย flow ตามไป · order ที่ให้ระบบเลือกไม่ถูกแตะ', () => {
  const { flowMap } = planReorder([flow(1, [A, B]), flow(0, [A, B])], [...rows(0, [A, B]), ...rows(1, [A, B])]);
  assert.strictEqual(remapWip({ wip_flow_index: 0, wip_start_step_index: 0 }, flowMap), null);
  assert.strictEqual(remapWip({ wip_flow_index: null, wip_start_step_index: null, flow_locked: 0 }, flowMap), null);
  assert.strictEqual(remapWip({ wip_flow_index: 0, wip_start_step_index: 0, flow_locked: true }, flowMap).flow, 1);
  const r = remapWip({ wip_flow_index: 1, wip_start_step_index: 1 }, flowMap);
  assert.deepStrictEqual([r.flow, r.start, r.lock], [0, 1, false]);
  assert.strictEqual(remapWip({ wip_flow_index: 1, wip_start_step_index: 0 }, flowMap).lock, true); // Flow 0 ไม่ล็อก = เส้นทางหาย
  assert.strictEqual(remapWip({ wip_flow_index: 9, wip_start_step_index: 1 }, flowMap), null);
});

test('remapWip: ล็อกเส้นทางเอง (เริ่มขั้นแรก) — ขั้นแรกเปลี่ยนต้องล้างเครื่องของขั้นแรก ไม่เปลี่ยนต้องคงไว้', () => {
  const map = (o) => planReorder([flow(0, o)], rows(0, [A, B, C])).flowMap;
  const o = { wip_flow_index: 0, wip_start_step_index: 0, flow_locked: true, wip_machine: 'M1' };
  const r = remapWip(o, map([B, A, C]));
  assert.deepStrictEqual([r.flow, r.start, r.clear, r.from_step, r.to_step, r.redo], [0, 0, true, 'A', 'B', []]);
  assert.strictEqual(remapWip(o, map([A, C, B])), null);
  assert.strictEqual(remapWip({ ...o, wip_machine: '' }, map([B, A, C])), null);
});
