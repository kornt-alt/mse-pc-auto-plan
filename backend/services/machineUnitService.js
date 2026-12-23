// services/machineUnitService.js — ส่วน DB ของทะเบียนเครื่องจักร (machine_master, 2026-12-22)
// ⚠️ ทุกจุดที่ตัดสินหน่วยวัน/นาทีต้องโหลดผ่านไฟล์นี้ (แผน, model-info, routing_review, calendar generate)
//    ตัวโหลดสองตัวจะตอบไม่ตรงกันโดยไม่มีอะไรเตือน — กติกาเดียวกับ issueDateService
// อ่านใหม่ทุกครั้ง ไม่ cache — แก้หน่วยบนหน้าเว็บแล้วมีผลรอบถัดไปโดยไม่ต้อง restart
// ตารางเป็น DDL รันมือ → ไม่มีตาราง = {} = กติกา keyword เดิม (scheduler/dayUnit.js)
'use strict';
// db/pool lazy-require — ส่วน pure (toUnitMap) เทสได้โดยไม่ต้องมี .env
const query = (...a) => require('../db/pool').query(...a);
const { unitKey } = require('../scheduler/dayUnit');

const UNITS = ['MINUTE', 'DAY'];

async function hasMachineMaster() {
  const rows = await query("SELECT OBJECT_ID('machine_master') AS id");
  return rows[0]?.id != null;
}

// rows → { 'MACHINE (trim+upper)': 'DAY'|'MINUTE' } — pure (แยกไว้เทส)
function toUnitMap(rows) {
  const out = {};
  for (const r of rows || []) {
    const u = String(r.unit ?? '').trim().toUpperCase();
    if (r.machine && UNITS.includes(u)) out[unitKey(r.machine)] = u;
  }
  return out;
}

async function loadMachineUnits() {
  if (!(await hasMachineMaster())) return {};
  return toUnitMap(await query('SELECT machine, unit FROM machine_master'));
}

module.exports = { UNITS, hasMachineMaster, toUnitMap, loadMachineUnits };
