// utils/productionImport.js — กติกาล้วนของการนำยอดผลิตจริง (MSE DAILY PRO DASHBOARD.xlsx) เข้าระบบ
// ใช้โดย services/productionImportService.js (หน้า Import) และ tools/production_import/ (สคริปต์)
// pure: ไม่แตะ DB / เครือข่าย / นาฬิกา / ไฟล์ — ทดสอบที่ __tests__/productionImport.test.js
'use strict';

const { pickFlowByActuals, machinesByStepName } = require('../scheduler/flowPick');

const TAG = 'XLSIMPORT'; // production_records.employee ของแถวที่สคริปต์นี้เขียน — รันซ้ำลบเฉพาะแถวนี้
const HEADERS = ['DATE', 'MACHINE', 'C/O NO.', 'DUE DATE', 'ITEM NO.', "PLAN Q'TY", 'ACC OUTPUT', 'NG QTY', 'ACTUAL QTY', 'STEP'];
const SAP_CO = /^\d{10}$/;

// ชื่อเครื่องใน Excel → เครื่อง/step ในระบบ (Blackening = BLACKENING MSE — Korn เลือก 2026-12-24)
const MACHINE_ALIAS = {
  BLACKENING: { machine: 'BLACKENING MSE', step: 'BLACKENING' },
  HEAT: { machine: 'HEAT-TREATMENT', step: 'HEAT-TREATMENT' },
  BARREL: { machine: 'BARRELL', step: 'BARRELL' },
};

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const upper = (v) => str(v).toUpperCase();
const num = (v) => {
  const n = Number(str(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const round = (n) => Math.round(n * 1000) / 1000;

// เลขวันของ Excel → 'YYYY-MM-DD' (คิดเป็น UTC ล้วน ไม่ขึ้นกับ timezone เครื่อง)
function serialToIso(v) {
  if (typeof v !== 'number' || !(v > 0)) return '';
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
}

// matrix = sheet_to_json(header:1, raw:true, defval:null) → แถวที่ normalize แล้ว (line = เลขแถวใน Excel)
function parseSheet(matrix) {
  const head = (matrix[0] || []).map(upper);
  const missing = HEADERS.filter((h) => !head.includes(h));
  if (missing.length) throw new Error(`ชีทขาดคอลัมน์: ${missing.join(', ')}`);
  const at = Object.fromEntries(HEADERS.map((h) => [h, head.indexOf(h)]));
  const rows = [];
  for (let i = 1; i < matrix.length; i += 1) {
    const r = matrix[i] || [];
    if (r.every((c) => c === null || c === '')) continue;
    rows.push({
      line: i + 1,
      date: serialToIso(r[at.DATE]),
      machine: upper(r[at.MACHINE]),
      co: str(r[at['C/O NO.']]),
      item: upper(r[at['ITEM NO.']]),
      due: serialToIso(r[at['DUE DATE']]),
      planQty: num(r[at["PLAN Q'TY"]]),
      acc: num(r[at['ACC OUTPUT']]),
      ng: num(r[at['NG QTY']]),
      actual: num(r[at['ACTUAL QTY']]),
      step: upper(r[at.STEP]),
    });
  }
  return rows;
}

const distinctCo = (rows) => [...new Set(rows.map((r) => r.co).filter(Boolean))];

// ---------- SAP ----------
const sapDate = (v) => {
  const s = str(v);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (!/^\d{8}$/.test(s) || s.startsWith('0000') || s.slice(4, 6) === '00' || s.slice(6) === '00') return '';
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`;
};
const noZeros = (v) => str(v).replace(/\.0$/, '').replace(/^0+/, '');

// แถวดิบของ SAP (1 แถวต่อ component) → order 1 ใบ · กติกาเดียวกับ frontend/src/utils/hanaOrders.js
function mapSapOrder(co, raw) {
  const rows = (raw || []).filter((r) => r && noZeros(r.OrderNumber) === noZeros(co));
  if (rows.length === 0) return null;
  const first = rows[0];
  const text = str(first.MaterialDescription);
  const parts = text.split('/').map((p) => p.trim());
  let description = text;
  if (parts.length >= 3) description = `${parts[0]} ${parts.slice(2).join('/')}`;
  else if (parts.length === 2) description = parts[0];
  const join = (key) => [...new Set(rows.map((r) => str(r[key])).filter(Boolean))].join(' / ');
  const received = rows.map((r) => r.GRQtyForOrderItem).filter((v) => str(v) !== '').map(num);
  return {
    batch: co,
    model: upper(parts.length > 1 ? parts[1] : text),
    description,
    qty: num(first.TotalOrderQuantity),
    due: sapDate(first.BasicFinishDate),
    received: received.length ? Math.max(...received) : null, // null = SAP ไม่ส่งช่องนี้มา → ห้ามปิดงาน
    material: join('ComponentMaterial'),
    materialDesc: join('ComponentMaterialDescription'),
  };
}
const isFullyReceived = (o) => !!o && o.qty > 0 && o.received !== null && o.received >= o.qty;

// ---------- routing ----------
// → Map<MODEL, Map<flow, { steps: [NAME...] ตามลำดับ, stepsObj: {pos: NAME}, machinesObj: {pos: [MACHINE...]} }>>
// ⚠️ pos = ตำแหน่งในลำดับ ไม่ใช่ step_index ใน DB (เลขข้ามได้) — engine ใช้ตำแหน่งกับ wip_start_step_index
function buildRouting(routingRows, machineRows) {
  const machines = new Map();
  for (const m of machineRows) {
    const key = `${upper(m.model)}|${Number(m.flow_index) || 0}|${Number(m.step_index) || 0}`;
    if (!machines.has(key)) machines.set(key, []);
    machines.get(key).push(upper(m.machine));
  }
  const raw = new Map();
  for (const r of routingRows) {
    const model = upper(r.model);
    const flow = Number(r.flow_index) || 0;
    if (!raw.has(model)) raw.set(model, new Map());
    if (!raw.get(model).has(flow)) raw.get(model).set(flow, new Map());
    raw.get(model).get(flow).set(Number(r.step_index) || 0, upper(r.step_name));
  }
  const out = new Map();
  for (const [model, flows] of raw) {
    const byFlow = new Map();
    for (const flow of [...flows.keys()].sort((a, b) => a - b)) {
      const sorted = [...flows.get(flow)].sort((a, b) => a[0] - b[0]);
      const f = { steps: [], stepsObj: {}, machinesObj: {} };
      sorted.forEach(([idx, name], pos) => {
        f.steps.push(name);
        f.stepsObj[pos] = name;
        f.machinesObj[pos] = machines.get(`${model}|${flow}|${idx}`) || [];
      });
      byFlow.set(flow, f);
    }
    out.set(model, byFlow);
  }
  return out;
}

const aliasOf = (row) => {
  const a = MACHINE_ALIAS[row.machine];
  return { ...row, machine: a ? a.machine : row.machine, step: row.step || (a ? a.step : '') };
};

// Excel เขียน '3RD' แต่ routing รวมเป็น '3RD/4TH' — ใช้ชื่อใน routing เมื่อไม่มี flow ไหนมี step+เครื่องนั้นตรงตัว
// และมีชื่อรวมที่เข้าได้ทั้ง step และเครื่องเพียงชื่อเดียว (ไม่งั้นไปตกที่ flow อื่นที่บังเอิญมีชื่อ 3RD)
function combinedStepName(flows, step, machine) {
  const found = new Set();
  for (const f of flows.values()) {
    for (let i = 0; i < f.steps.length; i += 1) {
      if (!f.machinesObj[i].includes(machine)) continue;
      if (f.steps[i] === step) return null;
      if (f.steps[i].split('/').map(upper).includes(step)) found.add(f.steps[i]);
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

// เลือก flow ด้วยตัวเดียวกับ engine แล้วบอกด้วยว่ามี flow อื่นเสมอกันไหม
function chooseFlow(flows, rows) {
  const names = new Set();
  const machineOf = {};
  for (const r of rows) if (r.actual > 0 && r.step) { names.add(r.step); machineOf[r.step] = r.machine; }
  const available = new Map([...flows].map(([f, v]) => [f, v.stepsObj]));
  const fixed = new Map([...flows].map(([f, v]) => [f, v.machinesObj]));
  const flow = pickFlowByActuals({
    availableFlows: available, actualStepNames: names, actualMachines: machineOf, fixedMachineForModel: fixed,
  });
  const score = (f) => {
    const by = machinesByStepName(available.get(f), fixed.get(f));
    let hit = 0; let mach = 0;
    for (const n of names) if (by.has(n)) { hit += 1; if (by.get(n).has(machineOf[n])) mach += 1; }
    return `${hit}|${mach}`;
  };
  const tied = [...flows.keys()].filter((f) => score(f) === score(flow));
  return { flow, tied };
}

// ---------- NG ----------
// NG ในไฟล์เป็นยอดสะสมต่อ C/O+STEP ที่ซ้ำทุกแถว และ ACTUAL รวม NG อยู่แล้ว (BAL = PLAN + NG − ACC ตรง 114/114)
// → หัก NG ครั้งเดียวจากแถวล่าสุดย้อนขึ้นไป
function splitNg(rows) {
  const list = [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.line - b.line))
    .map((r) => ({ ...r, ngQty: 0 }));
  let left = rows.reduce((m, r) => Math.max(m, r.ngGroup ?? r.ng), 0);
  for (let i = list.length - 1; i >= 0 && left > 0; i -= 1) {
    const take = Math.min(left, list[i].actual);
    list[i].ngQty = take;
    left = round(left - take);
  }
  return { rows: list.map((r) => ({ ...r, okQty: round(r.actual - r.ngQty) })), ngLeft: left };
}

// ---------- WIP ----------
// ตำแหน่งของ step: ชื่อไม่ซ้ำ = ตรงตัว · ชื่อซ้ำใน flow (WASH, HEAT…) = ตำแหน่งแรกหลัง step ที่เริ่มก่อนหน้า
function positionsOf(steps, stats) {
  const at = (n) => steps.map((s, i) => (s === n ? i : -1)).filter((i) => i >= 0);
  const pos = {};
  const repeated = [];
  for (const n of Object.keys(stats)) if (at(n).length === 1) [pos[n]] = at(n);
  for (const n of Object.keys(stats)) {
    const all = at(n);
    if (all.length < 2) continue;
    repeated.push(n);
    const before = Object.keys(pos).filter((k) => at(k).length === 1 && stats[k].first < stats[n].first).map((k) => pos[k]);
    const cur = before.length ? Math.max(...before) : -1;
    pos[n] = all.find((i) => i > cur) ?? all[all.length - 1];
  }
  return { pos, repeated };
}

// stats: { STEP: { total, ng, first, last, machine } } → จุดเริ่มแผน
// เริ่มที่ step แรกในไฟล์ที่ยังไม่ครบ · ครบหมด = step ถัดจากตัวท้าย
// step ที่ยอดน้อยกว่า step หลัง ๆ = ยอดช่วงก่อนไฟล์หายไป → ถือว่าผ่านแล้ว (คืนใน assumed)
function computeWip(steps, stats, orderQty) {
  const { pos, repeated } = positionsOf(steps, stats);
  const done = Object.keys(pos).sort((a, b) => pos[a] - pos[b]);
  if (done.length === 0) return null;
  const totalNg = done.reduce((s, n) => s + stats[n].ng, 0);
  const need = Math.max(0, orderQty - totalNg); // สูตรเดียวกับ planBuilder.buildFakeActuals
  const assumed = [];
  let start = null;
  for (const n of done) {
    if (stats[n].total >= need) continue;
    if (done.some((m) => pos[m] > pos[n] && stats[m].total > stats[n].total)) { assumed.push(n); continue; }
    start = pos[n];
    break;
  }
  const last = pos[done[done.length - 1]];
  const allDone = start === null && last === steps.length - 1;
  if (start === null) start = Math.min(last + 1, steps.length - 1);
  const before = done.filter((n) => pos[n] < start).sort((a, b) => (stats[a].last < stats[b].last ? -1 : 1));
  const prev = before[before.length - 1];
  const firstSeen = done.map((n) => stats[n].first).sort()[0];
  return {
    start,
    startStep: steps[start],
    // engine ทิ้งงานทั้งใบถ้า WIP ไม่มีวันจบของ step ก่อนหน้า — ต้องมีค่าเสมอ
    finishDate: prev ? stats[prev].last : firstSeen,
    machine: prev ? stats[prev].machine : null,
    skippedNoData: steps.slice(0, start).filter((s, i) => !done.some((n) => pos[n] === i)),
    assumed,
    repeated,
    allDone,
  };
}

/**
 * ผลของ C/O หนึ่งใบ: record ที่จะเขียน + flow + WIP + แถวที่ข้าม
 * rows = ทุกแถวของ C/O นี้ในไฟล์ · order = { model, qty }
 */
function resolveCo({ co, rows, order, routing }) {
  const out = { co, records: [], skipped: [], warnings: [], flow: null, tied: [], wip: null, steps: null };
  const skip = (r, reason) => out.skipped.push({ ...r, reason });
  let work = rows.map(aliasOf);

  const flows = routing.get(upper(order.model));
  if (!flows) out.warnings.push(`รุ่น ${order.model} ไม่มี routing — ใส่ยอดตามชื่อ step ในไฟล์ แต่วางแผนไม่ได้`);
  else if (work.some((r) => r.actual > 0)) {
    const renamed = new Set();
    work = work.map((r) => {
      const name = r.step && combinedStepName(flows, r.step, r.machine);
      if (!name) return r;
      renamed.add(`${r.step} @${r.machine} → ${name}`);
      return { ...r, step: name };
    });
    for (const n of renamed) out.warnings.push(`จับคู่ชื่อ step: ${n}`);
    const { flow, tied } = chooseFlow(flows, work);
    out.flow = flow;
    out.tied = tied;
    const f = flows.get(flow);
    out.steps = f.steps;
    work = work.map((r) => {
      if (r.step) return r;
      const names = [...new Set(f.steps.filter((s, i) => f.machinesObj[i].includes(r.machine)))];
      return names.length === 1 ? { ...r, step: names[0], inferred: true } : r;
    });
  }

  const groups = new Map();
  for (const r of work) {
    if (!r.step) { if (r.actual > 0) skip(r, 'ไม่มี STEP และหาจากเครื่องไม่ได้'); continue; }
    if (r.actual > 0 && !r.date) { skip(r, 'วันที่อ่านไม่ได้'); continue; }
    if (r.actual < 0) { skip(r, 'ยอดติดลบ'); continue; }
    if (out.steps && !out.steps.includes(r.step)) {
      if (r.actual > 0) skip(r, `ไม่มี step ${r.step} ใน Flow ${out.flow} (${out.steps.join(' > ')})`);
      continue;
    }
    if (!groups.has(r.step)) groups.set(r.step, []);
    groups.get(r.step).push(r);
  }

  const stats = {};
  for (const [step, list] of groups) {
    const ngs = [...new Set(list.map((r) => r.ng).filter((n) => n > 0))];
    if (ngs.length > 1) out.warnings.push(`${step}: NG ในไฟล์ไม่เท่ากันทุกแถว (${ngs.join(', ')}) ใช้ค่ามากสุด`);
    const ng = ngs.length ? Math.max(...ngs) : 0;
    const active = list.filter((r) => r.actual > 0).map((r) => ({ ...r, ngGroup: ng }));
    if (active.length === 0) {
      if (ng > 0) out.warnings.push(`${step}: มี NG ${ng} แต่ไม่มียอดผลิต — ไม่ได้นำเข้า`);
      continue;
    }
    const split = splitNg(active);
    if (split.ngLeft > 0) out.warnings.push(`${step}: NG มากกว่ายอดผลิต เหลือ ${split.ngLeft} ไม่ได้นำเข้า`);
    const total = round(active.reduce((s, r) => s + r.actual, 0));
    const acc = Math.max(...list.map((r) => r.acc));
    if (acc !== total) out.warnings.push(`${step}: ผลรวมรายวัน ${total} ไม่ตรง ACC OUTPUT ${acc} — ใช้ผลรวมรายวัน`);
    if (out.steps) {
      const allowed = machinesByStepName(flows.get(out.flow).stepsObj, flows.get(out.flow).machinesObj).get(step);
      const odd = [...new Set(active.map((r) => r.machine).filter((m) => !allowed.has(m)))];
      if (odd.length) out.warnings.push(`${step}: เครื่อง ${odd.join(', ')} ไม่อยู่ใน routing (มี ${[...allowed].join(', ')})`);
    }
    stats[step] = {
      total, ng: round(ng - split.ngLeft),
      first: split.rows[0].date, last: split.rows[split.rows.length - 1].date,
      machine: split.rows[split.rows.length - 1].machine,
    };
    out.records.push(...split.rows);
  }
  out.records.sort((a, b) => a.line - b.line);
  if (out.steps) out.wip = computeWip(out.steps, stats, order.qty);
  out.stats = stats;
  return out;
}

// ค่า WIP ที่จะลงใบนี้ — เริ่ม step แรก = ไม่ตั้ง WIP (engine เลือก flow จากยอดจริงเอง)
const NO_WIP = { flow: 0, start: 0, finish: null, machine: null };
const wipValues = (res) => (res && res.wip && res.wip.start > 0
  ? { flow: res.flow, start: res.wip.start, finish: res.wip.finishDate, machine: res.wip.machine }
  : { ...NO_WIP });
const sameWip = (a, b) => ['flow', 'start', 'finish', 'machine'].every((k) => upper(a[k]) === upper(b[k]));

// WIP ที่การนำเข้ารอบก่อนต้องเคยตั้งไว้ — คำนวณย้อนจากแถว XLSIMPORT ที่อยู่ใน DB (ไม่ต้องเก็บ state แยก)
// records: [{ process_step, machine, qty_ok, qty_ng, working_date }] เรียงตาม id
function wipFromRecords(records, order, routing) {
  const flows = routing.get(upper(order.model));
  if (!flows || !records || records.length === 0) return { ...NO_WIP };
  const rows = records.map((r) => ({
    step: upper(r.process_step), machine: upper(r.machine), date: str(r.working_date),
    ng: num(r.qty_ng), actual: round(num(r.qty_ok) + num(r.qty_ng)),
  }));
  const { flow } = chooseFlow(flows, rows);
  const stats = {};
  for (const r of rows) {
    const s = (stats[r.step] ??= { total: 0, ng: 0, first: r.date, last: r.date, machine: r.machine });
    s.total = round(s.total + r.actual);
    s.ng = round(s.ng + r.ng);
    if (r.date < s.first) s.first = r.date;
    if (r.date >= s.last) { s.last = r.date; s.machine = r.machine; }
  }
  return wipValues({ flow, wip: computeWip(flows.get(flow).steps, stats, order.qty) });
}

// PC แก้เส้นทาง/WIP เองหรือยัง: ค่าใน DB ต้องเท่ากับที่การนำเข้ารอบก่อนตั้งไว้ (ไม่เคย = ค่าว่าง)
function wipEditedByUser(dbRow, lastWip) {
  if (dbRow.flow_locked === true || dbRow.flow_locked === 1) return true;
  const now = {
    flow: Number(dbRow.wip_flow_index) || 0, start: Number(dbRow.wip_start_step_index) || 0,
    finish: str(dbRow.wip_finish_date) || null, machine: str(dbRow.wip_machine) || null,
  };
  return !sameWip(now, lastWip || NO_WIP);
}

module.exports = {
  TAG, SAP_CO, MACHINE_ALIAS, NO_WIP, serialToIso, parseSheet, distinctCo, mapSapOrder, isFullyReceived,
  buildRouting, chooseFlow, splitNg, computeWip, resolveCo, wipValues, wipFromRecords, wipEditedByUser, upper, str, num, round,
};
