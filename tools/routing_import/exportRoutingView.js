// exportRoutingView.js — ดึง routing ทั้งหมดใน DB ออกเป็น Excel หน้าตาแบบชีท `d (2)` ของ Job ticket sheet
// (1 แถว = 1 step, Machine1..7 = เครื่องทางเลือกเรียงตาม alternative_index) ไว้ให้คนตรวจด้วยตา
// SELECT อย่างเดียว ไม่เขียน DB
//
// รันจาก backend/ (ใช้ .env + node_modules ของ backend):
//   node ../tools/routing_import/exportRoutingView.js [--out=<file.xlsx>] [--xlsm=<Job ticket sheet>]
//   --xlsm ใช้เติม Spec/Name ของรุ่นที่ product_master ไม่มี (ไม่ใส่ก็ได้)
'use strict';
const path = require('path');
const fs = require('fs');

const BACKEND = process.cwd();
const req = (p) => require(path.join(BACKEND, p));
const XLSX = req('node_modules/xlsx');
const { query } = req('db/pool');
const { isDayUnitStep } = req('scheduler/dayUnit');
const { DAY_UNIT_KEYWORDS } = req('config/constants');
const { loadMachineUnits } = req('services/machineUnitService'); // ทะเบียนเครื่องจักร — {} = keyword

const ROOT = path.resolve(BACKEND, '..');
const arg = (name, def) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
};
const OUT = path.resolve(arg('out', path.join(ROOT, 'data/rounting_update/out/routing_view_from_db.xlsx')));
const XLSM = arg('xlsm', path.join(ROOT, 'data/rounting_update/Job ticket sheet update_Rev.A.xlsm'));

const ORD = ['1ST', '2ND', '3RD', '4TH', '5TH', '6TH', '7TH', '8TH', '9TH', '10TH'];
const MAX_MACHINES = 7;
const MAX_COMMENTS = 6;
const fmt = (n) => (n == null ? '' : Number(n));

// Spec/Name จากชีท d (2) — ไม่มีไฟล์ก็ข้าม
function loadSheetNames() {
  const map = new Map();
  if (!XLSM || !fs.existsSync(XLSM)) return map;
  const wb = XLSX.readFile(XLSM, { sheets: ['d (2)'] });
  const ws = wb.Sheets['d (2)'];
  if (!ws) return map;
  for (const r of XLSX.utils.sheet_to_json(ws, { defval: '' })) {
    const code = String(r.ItemCode || '').trim();
    if (code && !map.has(code)) map.set(code, { spec: String(r.Spec || '').trim(), name: String(r.Name || '').trim() });
  }
  return map;
}

(async () => {
  const hasHandling = (await query("SELECT COL_LENGTH('machine_config','handling_time') AS c"))[0].c != null;
  const hasActive = (await query("SELECT COL_LENGTH('machine_config','is_active') AS c"))[0].c != null;
  const hasComments = (await query("SELECT COL_LENGTH('machine_config','comments') AS c"))[0].c != null;
  const units = await loadMachineUnits();

  const [routing, machines, products] = await Promise.all([
    query('SELECT model, flow_index, step_index, step_name FROM routing_config ORDER BY model, flow_index, step_index'),
    query(`SELECT model, flow_index, step_index, alternative_index, machine, cycle_time, setup_time
                  ${hasHandling ? ', handling_time' : ''}${hasActive ? ', is_active' : ''}${hasComments ? ', comments' : ''}
             FROM machine_config ORDER BY model, flow_index, step_index, alternative_index, id`),
    query('SELECT model, description FROM product_master'),
  ]);
  const sheetNames = loadSheetNames();
  const desc = new Map(products.map((p) => [p.model, p.description]));

  const byStep = new Map();
  for (const m of machines) {
    const k = `${m.model}|${m.flow_index}|${m.step_index}`;
    if (!byStep.has(k)) byStep.set(k, []);
    byStep.get(k).push(m);
  }

  // ---- ชีท routing: แบบ d (2) ----
  const header = [
    'Spec', 'Name', 'ItemCode',
    ...Array.from({ length: MAX_MACHINES }, (_, i) => `Machine${i + 1}`),
    ...Array.from({ length: MAX_COMMENTS }, (_, i) => `Comment ${i + 1}`),
    'Cycle time', 'Sequence', 'Process?',
    // ส่วนขยายที่ d (2) ไม่มี — ไว้ตรวจค่าที่ระบบใช้จริง
    'หน่วย CT', 'CT ทุกเครื่อง', 'Setup', 'Handling', 'เครื่องปิดใช้งาน', 'FlowIndex', 'StepIndex',
  ];
  const rows = [header];
  const overflow = [];
  for (const r of routing) {
    const alts = byStep.get(`${r.model}|${r.flow_index}|${r.step_index}`) || [];
    const fromSheet = sheetNames.get(r.model);
    const spec = desc.get(r.model) || fromSheet?.spec || '';
    const name = fromSheet?.name || String(spec).split(/\s+/)[0] || '';
    if (alts.length > MAX_MACHINES) overflow.push(`${r.model} ${r.step_name}`);
    const mNames = alts.map((a) => a.machine);
    const comments = [...new Set(alts.map((a) => String(a.comments ?? '').trim()).filter(Boolean))];
    const cts = [...new Set(alts.map((a) => Number(a.cycle_time)))];
    const dayUnit = isDayUnitStep(r.step_name || '', alts[0]?.machine || '', DAY_UNIT_KEYWORDS, units);
    rows.push([
      spec, name, r.model,
      ...Array.from({ length: MAX_MACHINES }, (_, i) => mNames[i] || ''),
      ...Array.from({ length: MAX_COMMENTS }, (_, i) => comments[i] || ''),
      alts.length ? fmt(alts[0].cycle_time) : '',
      r.step_name,
      ORD[r.flow_index] || `FLOW${r.flow_index}`,
      alts.length === 0 ? 'ไม่มีเครื่อง' : dayUnit ? 'วัน' : 'นาที/ชิ้น',
      cts.length > 1 ? alts.map((a) => `${a.machine}=${a.cycle_time}`).join(', ') : '',
      alts.length ? fmt(alts[0].setup_time) : '',
      alts.length && hasHandling ? fmt(alts[0].handling_time) : '',
      alts.filter((a) => a.is_active === false || a.is_active === 0).map((a) => a.machine).join(', '),
      r.flow_index, r.step_index,
    ]);
  }

  // ---- ชีท machines: สรุปเครื่อง ----
  const mStat = new Map();
  for (const m of machines) {
    const s = mStat.get(m.machine) || { models: new Set(), rows: 0, inactive: 0, cts: [], steps: new Set() };
    s.models.add(m.model);
    s.rows += 1;
    if (m.is_active === false || m.is_active === 0) s.inactive += 1;
    s.cts.push(Number(m.cycle_time));
    mStat.set(m.machine, s);
  }
  const stepName = new Map(routing.map((r) => [`${r.model}|${r.flow_index}|${r.step_index}`, r.step_name]));
  for (const m of machines) {
    const sn = stepName.get(`${m.model}|${m.flow_index}|${m.step_index}`) || '';
    mStat.get(m.machine).dayUnit = mStat.get(m.machine).dayUnit || isDayUnitStep(sn, m.machine, DAY_UNIT_KEYWORDS, units);
  }
  const mRows = [['ลำดับ', 'Machine', 'จำนวนรุ่น', 'จำนวนแถว', 'ปิดใช้งาน (แถว)', 'หน่วย CT', 'CT ต่ำสุด', 'CT สูงสุด']];
  [...mStat.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .forEach(([name, s], i) => mRows.push([
      i + 1, name, s.models.size, s.rows, s.inactive, s.dayUnit ? 'วัน' : 'นาที/ชิ้น',
      Math.min(...s.cts), Math.max(...s.cts),
    ]));

  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet(rows);
  ws1['!cols'] = header.map((h, i) => ({ wch: i === 0 ? 34 : i < 3 ? 14 : /Comment|CT ทุก/.test(h) ? 24 : 11 }));
  ws1['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: header.length - 1 } }) };
  XLSX.utils.book_append_sheet(wb, ws1, 'routing');
  const ws2 = XLSX.utils.aoa_to_sheet(mRows);
  ws2['!cols'] = [{ wch: 6 }, { wch: 20 }, { wch: 10 }, { wch: 10 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 10 }];
  XLSX.utils.book_append_sheet(wb, ws2, 'machines');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  XLSX.writeFile(wb, OUT);

  const models = new Set(routing.map((r) => r.model));
  console.log(`✅ ${OUT}`);
  console.log(`   รุ่น ${models.size} · step ${routing.length} แถว · แถวเครื่อง ${machines.length} · เครื่อง ${mStat.size} ตัว`);
  if (overflow.length) console.log(`   ⚠️ step ที่มีเครื่องเกิน ${MAX_MACHINES}: ${overflow.join('; ')}`);
  console.log(mRows.slice(1).map((r) => `   ${r[1]}: ${r[2]} รุ่น ${r[3]} แถว ${r[5]}`).join('\n'));
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
