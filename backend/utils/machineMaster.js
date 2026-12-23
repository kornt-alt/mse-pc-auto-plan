// utils/machineMaster.js — ส่วน pure ของหน้า Machine Master (ทะเบียนเครื่องจักร, 2026-12-22)
// รวมเครื่องที่อยู่ใน routing (machine_config) กับเครื่องในทะเบียน แล้วบอกหน่วย/ที่มา/ปฏิทินต่อเครื่อง
// ไม่แตะ DB/นาฬิกา — route ส่งแถวกับ today มาเอง
'use strict';
const { isDayUnitStep, isDayUnitMachine, unitKey } = require('../scheduler/dayUnit');

// หน่วยตามกติกา keyword เดิมของเครื่องหนึ่ง จากทุก step ที่มันรัน (step HEAT ไม่นับ — วันเสมอไม่ว่าเครื่องอะไร)
//   ทุก step วัน = 'DAY' · ทุก step นาที = 'MINUTE' · ปนกัน = 'MIXED' (ไม่มีหน่วยเดียวที่ให้แผนเดิม)
function keywordUnit(machine, stepNames, keywords) {
  let day = 0;
  let min = 0;
  for (const st of stepNames) {
    if (String(st || '').toUpperCase().includes('HEAT')) continue;
    if (isDayUnitStep(st, machine, keywords)) day += 1;
    else min += 1;
  }
  if (day && min) return 'MIXED';
  if (day) return 'DAY';
  if (min) return 'MINUTE';
  return isDayUnitMachine(machine, keywords) ? 'DAY' : 'MINUTE';
}

// configRows: [{ machine, model, step_name }] (หนึ่งแถวต่อ machine_config)
// masterRows: [{ machine, unit, machine_group, note, updated_at, updated_by }]
// calendarRows: [{ machine, last_date, days_ahead }] — days_ahead = วันตั้งแต่ today ที่ available_time > 0
function summarizeMachines({ configRows = [], masterRows = [], calendarRows = [], keywords = [] }) {
  const byKey = new Map();
  const get = (name) => {
    const k = unitKey(name);
    if (!byKey.has(k)) {
      byKey.set(k, { machine: String(name).trim(), models: new Set(), steps: [], rows: 0, master: null, cal: null });
    }
    return byKey.get(k);
  };
  for (const r of configRows) {
    if (!r.machine || !String(r.machine).trim()) continue;
    const e = get(r.machine);
    e.rows += 1;
    if (r.model) e.models.add(r.model);
    e.steps.push(r.step_name || '');
  }
  for (const m of masterRows) if (m.machine) get(m.machine).master = m;
  for (const c of calendarRows) {
    if (c.machine && byKey.has(unitKey(c.machine))) byKey.get(unitKey(c.machine)).cal = c;
  }

  return [...byKey.values()]
    .map((e) => {
      const kwUnit = e.rows ? keywordUnit(e.machine, e.steps, keywords) : null;
      const regUnit = e.master ? String(e.master.unit || '').toUpperCase() : null;
      const unit = regUnit || kwUnit;
      const daysAhead = Number(e.cal?.days_ahead) || 0;
      return {
        machine: e.machine,
        registered: !!e.master,
        unit, // 'DAY' | 'MINUTE' | 'MIXED' (เฉพาะยังไม่ลงทะเบียน) | null
        unit_source: e.master ? 'master' : 'keyword',
        keyword_unit: kwUnit,
        machine_group: e.master?.machine_group ?? null,
        note: e.master?.note ?? null,
        updated_at: e.master?.updated_at ?? null,
        updated_by: e.master?.updated_by ?? null,
        in_routing: e.rows > 0,
        routing_rows: e.rows,
        model_count: e.models.size,
        calendar_last_date: e.cal?.last_date ?? null,
        calendar_days_ahead: daysAhead,
        // คิดเป็นนาทีแต่ไม่มีวันทำงานเหลือในปฏิทิน → งานที่ลงเครื่องนี้หลุดแผนเป็น "เครื่องเต็ม"
        needs_calendar: e.rows > 0 && unit === 'MINUTE' && daysAhead === 0,
      };
    })
    .sort((a, b) => a.machine.localeCompare(b.machine));
}

// เครื่องที่ปุ่ม "ลงทะเบียนทั้งหมดตามค่าปัจจุบัน" จะเพิ่ม — ข้าม MIXED (ต้องให้คนเลือก ไม่งั้นแผนเปลี่ยน)
function registerAllRows(summary) {
  return summary
    .filter((r) => !r.registered && r.in_routing && (r.keyword_unit === 'DAY' || r.keyword_unit === 'MINUTE'))
    .map((r) => ({ machine: r.machine, unit: r.keyword_unit }));
}

module.exports = { keywordUnit, summarizeMachines, registerAllRows };
