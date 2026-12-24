// routingReorder.js — ลำดับ Flow/Step ที่จัดค้างไว้แต่ยังไม่บันทึก (pure)
// order = [{ flowIndex, steps: [step.id...] }] ตามลำดับใหม่ · null = ยังไม่ได้ขยับอะไร
// เลข flowIndex/stepIndex ใน node เป็นเลขเดิมเสมอ — backend เป็นคนแจกเลขใหม่ (utils/routingOrder.js)

export const orderOf = (tree) => tree.flows.map((f) => ({ flowIndex: f.flowIndex, steps: f.steps.map((s) => s.id) }));

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const move = (list, from, to) => {
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
};
const valid = (list, from, to) => from >= 0 && to >= 0 && from < list.length && to < list.length && from !== to;

// ลากกลับที่เดิม = ไม่มีอะไรค้าง (คืน null)
const settle = (tree, next) => (same(next, orderOf(tree)) ? null : next);

export function moveFlow(tree, order, flowIndex, to) {
  const cur = order ?? orderOf(tree);
  const from = cur.findIndex((f) => f.flowIndex === flowIndex);
  return valid(cur, from, to) ? settle(tree, move(cur, from, to)) : order;
}

export function moveStep(tree, order, flowIndex, stepId, to) {
  const cur = order ?? orderOf(tree);
  const flow = cur.find((f) => f.flowIndex === flowIndex);
  const from = flow ? flow.steps.indexOf(stepId) : -1;
  if (!flow || !valid(flow.steps, from, to)) return order;
  return settle(tree, cur.map((f) => (f === flow ? { ...f, steps: move(f.steps, from, to) } : f)));
}

// tree ที่เรียงตาม order — ใช้วาดหน้าจอ
export function applyOrder(tree, order) {
  if (!order) return tree;
  const flows = new Map(tree.flows.map((f) => [f.flowIndex, f]));
  return {
    ...tree,
    flows: order.map((o) => {
      const f = flows.get(o.flowIndex);
      const steps = new Map(f.steps.map((s) => [s.id, s]));
      return { ...f, steps: o.steps.map((id) => steps.get(id)) };
    }),
  };
}

// ส่งชื่อ step ไปด้วย — backend ใช้จับว่ามีคนแก้ routing ระหว่างที่เปิดหน้าค้างไว้
export const buildReorderPayload = (model, tree, order) => ({
  model,
  flows: applyOrder(tree, order).flows.map((f) => ({
    flow_index: f.flowIndex,
    steps: f.steps.map((s) => ({ step_index: s.stepIndex, step_name: s.stepName })),
  })),
});
