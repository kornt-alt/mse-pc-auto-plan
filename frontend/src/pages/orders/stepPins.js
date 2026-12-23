// stepPins.js — ตาราง "ล็อกเครื่องราย step" สำหรับ order ที่ไม่ได้ล็อกเส้นทาง (2026-12-22)
// engine ใช้ pin (orders.step_machines) กับทุก flow ที่มี step ชื่อนั้น + เครื่องนั้นอยู่ในตัวเลือก
// จึงแสดงเป็นรายชื่อ step ไม่ซ้ำข้าม flow และเครื่องเป็น union ของทุก flow
// key = ชื่อ step trim+upper (ตรงกับ backend/utils/stepMachines.js + engine pinnedMachine)
import { ownMachinesOf } from './wipEstimate';

export const stepKeyOf = (name) => String(name ?? '').trim().toUpperCase();

// modelSteps (GET /orders/model-info) → [{ key, step_name, machines }] เรียงตาม flow แล้ว step
export function uniquePinSteps(modelSteps = []) {
  const sorted = [...modelSteps].sort(
    (a, b) => (a.flow_index ?? 0) - (b.flow_index ?? 0) || (a.step_index ?? 0) - (b.step_index ?? 0)
  );
  const byKey = new Map();
  for (const st of sorted) {
    const key = stepKeyOf(st.step_name);
    if (!key) continue;
    const row = byKey.get(key) ?? { key, step_name: String(st.step_name).trim(), machines: [] };
    for (const m of ownMachinesOf(st)) if (!row.machines.includes(m)) row.machines.push(m);
    byKey.set(key, row);
  }
  return [...byKey.values()];
}

// เก็บเฉพาะ pin ที่ step ยังมีอยู่และเครื่องยังเป็นตัวเลือก
export function keepValidPins(saved = {}, rows = []) {
  const out = {};
  for (const r of rows) {
    const mac = saved[r.key];
    if (mac && r.machines.includes(mac)) out[r.key] = mac;
  }
  return out;
}
