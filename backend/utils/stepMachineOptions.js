// utils/stepMachineOptions.js — เครื่องทางเลือกของแต่ละ step ของรุ่นหนึ่ง (pure ไม่แตะ DB)
// ใช้ที่ GET /production/tracking: หน้า Shop Floor ให้หน้างานยืนยัน/เลือกเครื่องที่รันจริงก่อนบันทึกยอด
// key = ชื่อ step แบบ trim+upper (กติกาเดียวกับ utils/stepMachines.js — production_records.process_step
// และ orders.step_machines ใช้ชื่อ step ไม่ใช่ step_index)
'use strict';

const stepKey = (s) => String(s ?? '').trim().toUpperCase();
const inactive = (r) => r.is_active === false || r.is_active === 0;

// flowIndex = flow ที่ batch นี้รันจริง (resolveTrackingFlow) · null = ไม่รู้ → รวมทุก flow
function buildStepMachineOptions({ routingRows = [], machineRows = [], flowIndex = null }) {
  const nameOf = new Map();
  for (const r of routingRows) {
    const f = Number(r.flow_index) || 0;
    if (flowIndex !== null && f !== flowIndex) continue;
    nameOf.set(`${f}|${Number(r.step_index) || 0}`, stepKey(r.step_name));
  }
  const sorted = [...machineRows].sort(
    (a, b) =>
      (Number(a.flow_index) || 0) - (Number(b.flow_index) || 0) ||
      (Number(a.step_index) || 0) - (Number(b.step_index) || 0) ||
      (Number(a.alternative_index) || 0) - (Number(b.alternative_index) || 0)
  );
  const out = new Map();
  for (const m of sorted) {
    if (inactive(m) || !m.machine) continue;
    const name = nameOf.get(`${Number(m.flow_index) || 0}|${Number(m.step_index) || 0}`);
    if (!name) continue;
    const list = out.get(name) ?? [];
    if (!list.includes(m.machine)) list.push(m.machine);
    out.set(name, list);
  }
  return out;
}

module.exports = { buildStepMachineOptions, stepKey };
