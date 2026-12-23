// Pure helper — ตรวจว่าขั้นตอน/เครื่องเป็นแบบ "วางแผนเป็นวัน" (lead-time) ไม่ใช่ตาม capacity นาที
// แยกออกจาก method is_day_unit_machine ใน engine.js (L286-292) เพื่อไม่ให้ตรรกะ/keyword
// กระจายสองที่ (routes/orders.js model-info ต้องคิด is_day_unit เหมือน engine เป๊ะ)
// ห้าม import DB / clock — pure
'use strict';

//
// ทะเบียนเครื่องจักร (machine_master, 2026-12-22): `units` = { 'MACHINE (trim+upper)': 'DAY'|'MINUTE' }
// เครื่องที่มีแถวในทะเบียน → หน่วยตามทะเบียน (ชนะ keyword ทั้งของเครื่องและของชื่อ step)
// ไม่ส่ง units / ไม่มีแถว → กติกา keyword เดิมทุก bit (parity fixtures เข้าทางนี้)

const unitKey = (name) => String(name ?? '').trim().toUpperCase();

// หน่วยที่ทะเบียนบอก — ไม่มีแถว = null
function machineUnitOf(machine, units) {
  if (!units || !machine) return null;
  return units[unitKey(machine)] || null;
}

function keywordMatch(name, keywords) {
  if (!name) return false;
  const upper = unitKey(name);
  return (keywords || []).some((kw) => upper.includes(String(kw).trim().toUpperCase()));
}

// is_day_unit_machine (scheduler_core.py L286-292): match keyword กับชื่อ
// ใช้กับ "เครื่อง" เท่านั้นเมื่อส่ง units มา (ชื่อ step ที่บังเอิญตรงชื่อเครื่องต้องไม่ไปโดนทะเบียน — ใช้ isDayUnitStep)
function isDayUnitMachine(name, keywords, units) {
  const reg = machineUnitOf(name, units);
  if (reg) return reg === 'DAY';
  return keywordMatch(name, keywords);
}

// เงื่อนไข day-unit ระดับ step ที่ engine ใช้จริง (engine.js 2 จุด):
//   step มี HEAT || (เครื่องอยู่ในทะเบียน ? unit === 'DAY' : kw(machine) || kw(step))
function isDayUnitStep(stepName, machine, keywords, units) {
  if (String(stepName || '').toUpperCase().includes('HEAT')) return true;
  const reg = machineUnitOf(machine, units);
  if (reg) return reg === 'DAY';
  return keywordMatch(machine, keywords) || keywordMatch(stepName, keywords);
}

module.exports = { isDayUnitMachine, isDayUnitStep, machineUnitOf, unitKey };
