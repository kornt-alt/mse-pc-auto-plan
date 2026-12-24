import { applyOrder, buildReorderPayload, moveFlow, moveStep } from '../routingReorder';
import { buildRoutingTree } from '../routingTree';

const r = (id, f, s, n) => ({ id, flow_index: f, step_index: s, step_name: n });
const tree = buildRoutingTree([r(1, 0, 0, 'A'), r(2, 0, 1, 'B'), r(3, 0, 5, 'C'), r(4, 2, 0, 'X')], []);
const names = (o) => applyOrder(tree, o).flows.map((f) => `${f.flowIndex}:${f.steps.map((s) => s.stepName).join('')}`);

test('ลาก step ใน flow และลากกลับที่เดิม = ไม่มีอะไรค้าง', () => {
  const o = moveStep(tree, null, 0, 3, 0);
  expect(names(o)).toEqual(['0:CAB', '2:X']);
  expect(moveStep(tree, o, 0, 3, 2)).toBeNull();
});

test('ลาก flow · ขยับหลายครั้งสะสมกัน · นอกขอบไม่เปลี่ยน', () => {
  const o = moveFlow(tree, moveStep(tree, null, 0, 1, 1), 2, 0);
  expect(names(o)).toEqual(['2:X', '0:BAC']);
  expect(moveFlow(tree, o, 2, -1)).toBe(o);
  expect(moveStep(tree, o, 0, 99, 0)).toBe(o);
  expect(moveStep(tree, null, 0, 1, 9)).toBeNull();
});

test('payload ใช้เลขเดิม เรียงตามลำดับใหม่', () => {
  expect(buildReorderPayload('M', tree, moveStep(tree, null, 0, 3, 0)).flows[0]).toEqual({
    flow_index: 0,
    steps: [{ step_index: 5, step_name: 'C' }, { step_index: 0, step_name: 'A' }, { step_index: 1, step_name: 'B' }],
  });
});
