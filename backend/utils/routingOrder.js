// utils/routingOrder.js — ตรรกะล้วน ๆ ของ `POST /api/routing_config/reorder`
// (ลาก/กด ▲▼ จัดลำดับ step ใน flow และลำดับ flow หลายครั้ง แล้วบันทึกครั้งเดียว) — ไม่แตะ DB/clock จึงเทสได้ตรง ๆ
//
// หลักการ: ไม่สร้างเลข index ใหม่ — เอาเลขชุดเดิมที่มีอยู่จริงมาแจกตามลำดับใหม่
// ⚠️ ห้ามคิดเป็น 0..n-1 หรือ current ± 1 — ข้อมูลจริงมี index กระโดดได้ (0,1,3,7)

const toIndex = (v) => {
  if (v === null || v === undefined || v === '') return null; // Number(null) = 0 ไม่ใช่ NaN
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

// แถวจาก SELECT → ลิสต์ตัวเลขไม่ซ้ำ เรียงจากน้อยไปมาก (ตัด NULL/สตริงทิ้ง)
const sortedIndicesFromRows = (rows, column) =>
  [...new Set((rows || []).map((r) => toIndex(r?.[column])).filter((n) => n !== null))].sort((a, b) => a - b);

// body = { model, flows: [{ flow_index, steps: [{ step_index, step_name }] }] } — เลขเดิม เรียงตามลำดับใหม่
const parseReorder = (body) => {
  const model = String(body?.model ?? '').trim();
  if (!model) return { ok: false, error: 'ไม่ได้ระบุ Model' };
  if (!Array.isArray(body.flows) || body.flows.length === 0) return { ok: false, error: 'ไม่มีลำดับที่จะบันทึก' };
  const flows = [];
  for (const f of body.flows) {
    const flowIndex = toIndex(f?.flow_index);
    if (flowIndex === null || !Array.isArray(f.steps)) return { ok: false, error: 'ข้อมูลลำดับ Flow ไม่ถูกต้อง' };
    const steps = f.steps.map((s) => ({ stepIndex: toIndex(s?.step_index), stepName: String(s?.step_name ?? '').trim() }));
    if (steps.some((s) => s.stepIndex === null)) return { ok: false, error: 'ข้อมูลลำดับ Step ไม่ถูกต้อง' };
    flows.push({ flowIndex, steps });
  }
  return { ok: true, value: { model, flows } };
};

const STALE = 'Routing ของรุ่นนี้เปลี่ยนไปแล้วระหว่างที่เปิดหน้าค้างไว้ — กดรีเฟรชแล้วจัดลำดับใหม่';

// planReorder(flows, routingRows) → { ok, error } | { ok, stepMoves, flowMoves, flowMap }
//   stepMoves: [{ flow, from, to }] (flow = เลขเดิม) · flowMoves: [{ from, to }]
//   flowMap: Map<flow เดิม, { to, oldSteps: [step_index เดิมเรียงแล้ว], newOrder: [step_index เดิมตามลำดับใหม่] }>
// ชุด flow/step/ชื่อที่ส่งมาต้องตรงกับ DB เป๊ะ — ไม่งั้นมีคนแก้ระหว่างนั้น ห้ามเขียนทับ
const planReorder = (flows, routingRows) => {
  const db = new Map();
  for (const r of routingRows || []) {
    const f = toIndex(r.flow_index);
    const s = toIndex(r.step_index);
    if (f === null || s === null) return { ok: false, error: 'มีแถว Routing ที่ไม่มีเลขกำกับ — แก้เลขกำกับก่อนจัดลำดับ' };
    if (!db.has(f)) db.set(f, new Map());
    if (db.get(f).has(s)) return { ok: false, error: `Flow ${f} มี Step เลข ${s} ซ้ำกัน — แก้เลขกำกับก่อนจัดลำดับ` };
    db.get(f).set(s, String(r.step_name ?? '').trim());
  }
  if (new Set(flows.map((f) => f.flowIndex)).size !== flows.length || flows.length !== db.size) return { ok: false, stale: true, error: STALE };

  const flowIds = [...db.keys()].sort((a, b) => a - b);
  const stepMoves = [];
  const flowMoves = [];
  const flowMap = new Map();
  for (let i = 0; i < flows.length; i++) {
    const { flowIndex, steps } = flows[i];
    const names = db.get(flowIndex);
    const newOrder = steps.map((s) => s.stepIndex);
    if (!names || new Set(newOrder).size !== newOrder.length || newOrder.length !== names.size
      || steps.some((s) => names.get(s.stepIndex) !== s.stepName)) return { ok: false, stale: true, error: STALE };
    const oldSteps = [...names.keys()].sort((a, b) => a - b);
    newOrder.forEach((from, pos) => { if (from !== oldSteps[pos]) stepMoves.push({ flow: flowIndex, from, to: oldSteps[pos] }); });
    if (flowIndex !== flowIds[i]) flowMoves.push({ from: flowIndex, to: flowIds[i] });
    flowMap.set(flowIndex, { to: flowIds[i], oldSteps, newOrder, names });
  }
  return { ok: true, stepMoves, flowMoves, flowMap };
};

const num = (v) => Math.trunc(Number(v) || 0);

// จุดเริ่ม WIP ของ order หลังจัดลำดับใหม่ → null = ไม่ต้องแก้
// ⚠️ wip_start_step_index คือ **ตำแหน่ง** ใน flow (engine เทียบกับลำดับ array) ไม่ใช่ step_index
// เริ่มใหม่ = ตำแหน่งแรกสุดของ "ขั้นที่ยังไม่ทำ" ไม่ใช่ตามขั้นเริ่มเดิมเฉย ๆ:
//   ถ้าลากขั้นที่ยังไม่ทำขึ้นมาก่อนขั้นเริ่มเดิม การตามขั้นเดิมจะข้ามขั้นนั้นทิ้งเงียบ ๆ
const remapWip = (order, flowMap) => {
  const flow = num(order.wip_flow_index);
  const start = num(order.wip_start_step_index);
  const locked = order.flow_locked === true || order.flow_locked === 1;
  if (flow === 0 && start === 0 && !locked) return null; // "ให้ระบบเลือก" ไม่ใช่ปักที่ Flow 0
  const f = flowMap.get(flow);
  if (!f) return null;

  let newStart = start;
  if (start > 0 && start < f.oldSteps.length) {
    const remaining = new Set(f.oldSteps.slice(start));
    newStart = f.newOrder.findIndex((s) => remaining.has(s));
  }
  // ย้ายไป Flow 0 แล้วไม่มีจุดเริ่ม = หน้าตาเหมือน "ให้ระบบเลือก" → ต้องล็อกไว้ ไม่งั้นเส้นทางที่เลือกหาย
  const lock = !locked && f.to === 0 && newStart === 0;
  // จุดเริ่ม 0: wip_machine แปลว่า "เครื่องของขั้นแรก" → ล้างเมื่อเลิกเป็น WIP, ขั้นแรกเปลี่ยน หรือเพิ่งถูกล็อก
  // ไม่งั้นเครื่องของขั้นเก่าไปล็อกขั้นใหม่เงียบ ๆ (การปักเครื่องรายขั้นอยู่ที่ step_machines ตามชื่อ ไม่หาย)
  const clear = newStart === 0
    && (start > 0 || (!!String(order.wip_machine ?? '').trim() && (lock || f.newOrder[0] !== f.oldSteps[0])));
  if (f.to === flow && newStart === start && !clear) return null;
  const nameAt = (list, pos) => f.names.get(list[pos]) ?? '-';
  return {
    flow: f.to,
    start: newStart,
    clear,
    lock,
    from_step: nameAt(f.oldSteps, start),
    to_step: nameAt(f.newOrder, newStart),
    // ขั้นที่ทำแล้วแต่ตอนนี้อยู่หลังจุดเริ่ม — engine ข้ามให้เฉพาะขั้นที่มียอดใน production_records
    // ถ้าจุดเริ่มถูกตั้งด้วยมือโดยไม่มียอด ขั้นพวกนี้จะถูกวางแผนซ้ำ (จุดเริ่มเก็บได้ค่าเดียว) → UI ต้องเตือน
    redo: f.newOrder.slice(newStart).filter((st) => f.oldSteps.indexOf(st) < start).map((st) => f.names.get(st)),
  };
};

module.exports = { sortedIndicesFromRows, parseReorder, planReorder, remapWip };
