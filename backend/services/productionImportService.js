// services/productionImportService.js — นำยอดผลิตจริงจาก Excel + Order จาก SAP เข้า DB
//   สร้าง order ที่ยังไม่มี → ลงยอด (production_records.employee = 'XLSIMPORT') → ตั้งจุดเริ่ม WIP → ปิดใบที่ SAP รับครบ
//   ทุกอย่างอยู่ใน transaction ของผู้เรียก: preview = ทำจริงทั้งหมดแล้ว rollback จึงเห็นผลเดียวกับตอนบันทึก
// กติกาทั้งหมดอยู่ที่ utils/productionImport.js (pure) · SAP ถูกดึงมาแล้วจาก browser (server อยู่ DMZ ไปไม่ถึง)
'use strict';

const { bulkInsert } = require('../db/bulk');
const L = require('../utils/productionImport');

const { str, upper, num, round } = L;

const CLOSED_HEADER = ['C/O', 'Model', 'Description', 'จำนวนสั่ง', 'SAP รับเข้าแล้ว', 'Due', 'ยอดล่าสุดใน Excel', 'สถานะ'];
const NOTSAP_HEADER = ['C/O', 'Item', 'จำนวนสั่ง', 'Due', 'วันที่', 'เครื่อง', 'Step', 'ACTUAL (รวม NG)', 'NG สะสม', 'แถวใน Excel'];
const notSapRow = (r) => [r.co, r.item, r.planQty, r.due, r.date, r.machine, r.step, r.actual, r.ng, r.line];

async function selectIn(q, sql, list) {
  const out = [];
  for (let i = 0; i < list.length; i += 1000) {
    const chunk = list.slice(i, i + 1000);
    const params = Object.fromEntries(chunk.map((v, j) => [`b${j}`, v]));
    out.push(...await q(sql.replace('@list', chunk.map((_, j) => `@b${j}`).join(',')), params));
  }
  return out;
}

// ไฟล์ .xlsx (buffer) → แถวที่ normalize แล้ว — throw ข้อความไทยถ้าคอลัมน์ไม่ครบ
function readRows(buffer) {
  const X = require('xlsx');
  const wb = X.read(buffer, { type: 'buffer' });
  const ws = wb.Sheets.DAILY_REPORT || wb.Sheets[wb.SheetNames[0]];
  return L.parseSheet(X.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null }));
}

// C/O ที่ต้องไปถาม SAP (เลข 10 หลัก) กับที่ไม่ใช่เลข SAP
function splitBatches(rows) {
  const all = L.distinctCo(rows);
  return { batches: all.filter((c) => L.SAP_CO.test(c)), other: all.filter((c) => !L.SAP_CO.test(c)) };
}

// sapResults: { [C/O]: { status: 'ok'|'empty'|'error', rows, error } }
function prepare(rows, sapResults) {
  const { batches } = splitBatches(rows);
  const byCo = new Map(batches.map((c) => [c, []]));
  for (const r of rows) if (byCo.has(r.co)) byCo.get(r.co).push(r);
  const orders = new Map();
  const sapProblems = [];
  let noReceived = 0;
  for (const co of batches) {
    const r = sapResults ? sapResults[co] : null;
    if (!r || r.status === 'error') { sapProblems.push(`- ${co}: ${r ? r.error : 'ยังไม่ได้ดึงจาก SAP'}`); continue; }
    const o = L.mapSapOrder(co, r.rows);
    if (!o) { sapProblems.push(`- ${co}: ไม่พบใน SAP`); continue; }
    if (!(o.qty > 0) || !o.model) { sapProblems.push(`- ${co}: ข้อมูล SAP ใช้ไม่ได้ (model "${o.model}", จำนวน ${o.qty})`); continue; }
    if (o.received === null) noReceived += 1;
    orders.set(co, o);
  }
  if (noReceived) sapProblems.push(`- SAP ไม่ส่ง GRQtyForOrderItem มา ${noReceived} ใบ — ใบเหล่านี้ไม่ถูกปิดอัตโนมัติ`);
  return { byCo, orders, sapProblems };
}

// ตารางของไฟล์สรุปแยก (หน้าเว็บ/สคริปต์เอาไปเขียน .xlsx)
function summarySheets(rows, closed, committed) {
  const other = rows.filter((r) => r.co && !L.SAP_CO.test(r.co));
  const noCo = rows.filter((r) => !r.co && r.actual > 0);
  return {
    closed: [{
      name: 'ปิดเพราะ SAP รับครบ', header: CLOSED_HEADER,
      rows: closed.map(({ order: o, last, already }) => [o.batch, o.model, o.description, o.qty, o.received, o.due, last,
        already ? 'ปิดอยู่ก่อนแล้ว' : committed ? 'ปิดแล้ว' : 'จะปิด (ยังไม่บันทึก)']),
    }],
    not_sap: [
      { name: 'CO ไม่ใช่เลข SAP', header: NOTSAP_HEADER, rows: other.map(notSapRow) },
      { name: 'ไม่มีเลข CO', header: NOTSAP_HEADER, rows: noCo.map(notSapRow) },
    ],
  };
}

const ROLLBACK = Symbol('rollback');

/**
 * ทั้งกระบวนการใน transaction เดียว · apply=false หรือยอดอ่านกลับไม่ตรง → rollback ทั้งหมด
 * hook(result, md, section, q): สคริปต์ใช้จำลองแผนบนข้อมูลที่ยังไม่ commit (หน้าเว็บไม่ใช้)
 */
async function runImport({ transaction, rows, sapResults, apply, hook = null }) {
  const md = [];
  const section = (t, lines) => { if (lines.length) md.push('', `## ${t} (${lines.length})`, ...lines); };
  let result;
  let committed = false;
  try {
    await transaction(async (t) => {
      result = await work({ q: t.query, rows, ...prepare(rows, sapResults), md, section });
      if (hook) await hook(result, md, section, t.query);
      section('ยอดอ่านกลับไม่ตรง — ยกเลิกทั้งหมด', result.mismatch);
      if (!apply || result.mismatch.length) throw ROLLBACK;
    });
    committed = true;
  } catch (err) {
    if (err !== ROLLBACK) throw err;
  }
  return {
    ok: result.mismatch.length === 0, committed, md, summary: result.summary,
    sheets: summarySheets(rows, result.closed, committed),
  };
}

async function work({ q, rows, byCo, orders, sapProblems, md, section }) {
  const tx = { query: q };
  const cos = [...byCo.keys()];
  const routingRows = await q('SELECT model, flow_index, step_index, step_name FROM routing_config');
  const machineRows = await q('SELECT model, flow_index, step_index, machine FROM machine_config');
  const routing = L.buildRouting(routingRows, machineRows);
  // เขียนลง DB ด้วยตัวสะกดเดิมใน config — engine เทียบชื่อตรงตัว
  const spell = (list) => { const m = new Map(list.map((v) => [upper(v), v])); return (v) => m.get(v) ?? v; };
  const modelName = spell(routingRows.map((r) => r.model));
  const stepName = spell(routingRows.map((r) => r.step_name));
  const machineName = spell(machineRows.map((r) => r.machine));

  // UPDLOCK+HOLDLOCK: กันคนอื่นเพิ่ม/แก้ order ระหว่างที่อ่านแล้วกำลังจะเขียน
  const dbRows = await q(`SELECT batch, model, qty, plan_mode, is_deleted, flow_locked, wip_flow_index, wip_start_step_index,
                                 wip_finish_date, wip_machine FROM orders WITH (UPDLOCK, HOLDLOCK)`);
  const dbOrder = new Map(dbRows.map((r) => [str(r.batch), r]));
  const deleted = new Set(dbRows.map((r) => /^(.+)_del_\d+$/.exec(str(r.batch))).filter(Boolean).map((m) => m[1]));
  const foreign = new Set((await selectIn(q,
    `SELECT DISTINCT batch FROM production_records WHERE employee <> '${L.TAG}' AND batch IN (@list)`, cos)).map((r) => str(r.batch)));

  // ยอดที่นำเข้ารอบก่อน — ใช้บอกว่า WIP ใน DB ตอนนี้เป็นของการนำเข้าหรือ PC แก้เอง
  const oldRecs = new Map();
  for (const r of await selectIn(q, `SELECT id, batch, process_step, machine, qty_ok, qty_ng, working_date
      FROM production_records WHERE employee = '${L.TAG}' AND batch IN (@list) ORDER BY id`, cos)) {
    const b = str(r.batch);
    if (!oldRecs.has(b)) oldRecs.set(b, []);
    oldRecs.get(b).push(r);
  }

  const plan = []; const skippedCo = []; const modelDiff = []; const qtyDiff = []; const wipKept = [];
  const lost = new Map(); // C/O ที่ไม่ได้นำเข้า → เหตุผล
  for (const co of cos) {
    const db = dbOrder.get(co);
    let order = orders.get(co);
    const drop = (why) => { skippedCo.push(`- ${co}: ${why}`); lost.set(co, why); };
    if (deleted.has(co) && !db) { drop('เคยถูกลบในระบบ — ไม่สร้างใหม่'); continue; }
    if (foreign.has(co)) { drop('หน้างานยิงยอดในระบบแล้ว — ไม่แตะทั้งใบ'); continue; }
    if (!order && !db) { lost.set(co, 'ไม่มีข้อมูลจาก SAP'); continue; }
    if (db) order = { ...(order || { batch: co, description: '', due: '', received: null }), model: str(db.model), qty: num(db.qty) };
    const list = byCo.get(co);
    const items = [...new Set(list.map((r) => r.item).filter(Boolean))];
    if (items.some((i) => i !== upper(order.model))) {
      modelDiff.push(`- ${co}: ใช้ ${order.model}${routing.has(upper(order.model)) ? '' : ' (**ไม่มี routing**)'} · Excel ${items.join(', ')}${items.some((i) => routing.has(i)) ? '' : ' (ไม่มี routing)'}`);
    }
    const pq = Math.max(...list.map((r) => r.planQty));
    if (pq !== order.qty) qtyDiff.push(`- ${co}: ใช้ ${order.qty} · Excel ${pq}`);
    const res = L.resolveCo({ co, rows: list, order, routing });
    const close = L.isFullyReceived(order);
    const already = !!db && db.plan_mode === 'COMPLETED';
    const edited = !!db && L.wipEditedByUser(db, L.wipFromRecords(oldRecs.get(co), order, routing));
    if (edited && !already && res.records.length) wipKept.push(`- ${co}: เก็บเส้นทาง/WIP ที่ตั้งไว้ในระบบ (คำนวณจากไฟล์ได้ Flow ${res.flow} เริ่ม ${res.wip ? res.wip.startStep : '-'})`);
    plan.push({ co, db, order, res, close, already, edited, wip: close ? { ...L.NO_WIP } : L.wipValues(res) });
  }

  // ---------- orders ----------
  const has = async (c) => (await q(`SELECT COL_LENGTH('orders','${c}') AS c`))[0].c != null;
  const hasComponent = await has('component_material');
  let prio = (await q('SELECT MAX(priority) AS m FROM orders WHERE priority < 999'))[0].m ?? 0;
  const fresh = plan.filter((p) => !p.db)
    .sort((a, b) => ((a.order.due || '9999') < (b.order.due || '9999') ? -1 : (a.order.due || '9999') > (b.order.due || '9999') ? 1 : a.co < b.co ? -1 : 1));
  const cut = (v, n) => (str(v) ? str(v).slice(0, n) : null);
  await bulkInsert(tx, 'orders',
    ['batch', 'model', 'description', 'due_date', 'qty', 'priority', 'plan_mode', 'wip_flow_index', 'wip_start_step_index',
      'wip_finish_date', 'wip_machine', 'planning_mode', 'is_deleted', 'is_new', 'is_missing_routing',
      ...(hasComponent ? ['component_material', 'component_material_desc'] : [])],
    fresh.map((p) => {
      if (!p.close) prio += 1;
      return [p.co, modelName(upper(p.order.model)), cut(p.order.description, 255), p.order.due || null, p.order.qty,
        p.close ? 999 : prio, p.close ? 'COMPLETED' : 'NEW', p.wip.flow, p.wip.start, p.wip.finish,
        p.wip.machine ? machineName(p.wip.machine) : null, 'forward', 0, p.close ? 0 : 1, 0,
        cut(p.order.material, 255), cut(p.order.materialDesc, 1000)];
    }));
  for (const p of plan.filter((x) => x.db && !x.already)) {
    if (p.close) await q("UPDATE orders SET plan_mode = 'COMPLETED', priority = 999 WHERE batch = @b", { b: p.co });
    else if (!p.edited) {
      await q('UPDATE orders SET wip_flow_index = @f, wip_start_step_index = @s, wip_finish_date = @d, wip_machine = @m WHERE batch = @b',
        { b: p.co, f: p.wip.flow, s: p.wip.start, d: p.wip.finish, m: p.wip.machine ? machineName(p.wip.machine) : null });
    }
  }

  // ---------- production_records: ลบเฉพาะของสคริปต์เอง แล้วใส่ใหม่ ----------
  const doing = plan.map((p) => p.co);
  const before = plan.reduce((n, p) => n + (oldRecs.get(p.co)?.length || 0), 0);
  await selectIn(q, `DELETE FROM production_records WHERE employee = '${L.TAG}' AND batch IN (@list)`, doing);
  const recs = plan.flatMap((p) => p.res.records.map((r) => ({ ...r, step: stepName(r.step), machine: machineName(r.machine) })));
  await bulkInsert(tx, 'production_records',
    ['employee', 'batch', 'process_step', 'machine', 'qty_ok', 'qty_ng', 'mode_ng', 'working_date', 'working_shift', '[timestamp]'],
    recs.map((r) => [L.TAG, r.co, r.step, r.machine, r.okQty, r.ngQty, null, r.date, '', `${r.date} 12:00:00`]));

  // ---------- อ่านกลับ ----------
  const mismatch = [];
  const back = await selectIn(q, `SELECT batch, process_step, SUM(qty_ok) AS ok, SUM(qty_ng) AS ng, COUNT(*) AS n,
      MIN(CONVERT(VARCHAR(10), [timestamp], 23)) AS d1, MAX(CONVERT(VARCHAR(10), [timestamp], 23)) AS d2
      FROM production_records WHERE employee = '${L.TAG}' AND batch IN (@list) GROUP BY batch, process_step`, doing);
  const got = new Map(back.map((r) => [`${str(r.batch)}|${r.process_step}`, [round(num(r.ok)), round(num(r.ng)), num(r.n), r.d1, r.d2].join('/')]));
  const want = new Map();
  for (const r of recs) {
    const k = `${r.co}|${r.step}`;
    const w = want.get(k) || { ok: 0, ng: 0, n: 0, d1: r.date, d2: r.date };
    want.set(k, { ok: round(w.ok + r.okQty), ng: round(w.ng + r.ngQty), n: w.n + 1, d1: r.date < w.d1 ? r.date : w.d1, d2: r.date > w.d2 ? r.date : w.d2 });
  }
  for (const [k, w] of want) {
    const s = [w.ok, w.ng, w.n, w.d1, w.d2].join('/');
    if (got.get(k) !== s) mismatch.push(`- ${k}: ตั้งใจ ${s} · DB ${got.get(k)}`);
  }
  if (got.size !== want.size) mismatch.push(`- จำนวนกลุ่ม C/O+step: ตั้งใจ ${want.size} · DB ${got.size}`);
  const after = new Map((await selectIn(q, 'SELECT batch, plan_mode, wip_flow_index, wip_start_step_index, wip_finish_date, wip_machine, flow_locked FROM orders WHERE batch IN (@list)', doing)).map((r) => [str(r.batch), r]));
  for (const p of plan) {
    const r = after.get(p.co);
    if (!r) mismatch.push(`- ${p.co}: ไม่มี order ใน DB`);
    else if (p.close && r.plan_mode !== 'COMPLETED') mismatch.push(`- ${p.co}: ควรปิดแล้วแต่ยังเปิด`);
    else if (!p.close && !p.edited && !p.already && L.wipEditedByUser(r, p.wip)) mismatch.push(`- ${p.co}: WIP ใน DB ไม่ตรง`);
  }

  // ---------- รายงาน ----------
  const actual = rows.filter((r) => r.actual > 0);
  const sum = (l, f) => round(l.reduce((s, r) => s + f(r), 0));
  const skippedRows = plan.flatMap((p) => p.res.skipped);
  const lostRows = actual.filter((r) => lost.has(r.co));
  const outside = actual.filter((r) => !r.co || !L.SAP_CO.test(r.co));
  const pieces = [recs, skippedRows, lostRows, outside].map((l) => sum(l, (r) => r.actual));
  const balanced = recs.length + skippedRows.length + lostRows.length + outside.length === actual.length
    && round(pieces.reduce((a, b) => a + b, 0)) === sum(actual, (r) => r.actual);
  if (!balanced) mismatch.push('- ยอดแถว/ชิ้นของทุกกลุ่มรวมกันไม่เท่ากับในไฟล์');
  const closed = plan.filter((p) => p.close).map((p) => ({
    order: p.order, already: p.already,
    last: p.res.records.reduce((m, r) => (r.date > m ? r.date : m), ''),
  }));
  md.push('', '## สรุปยอด',
    `- ในไฟล์มียอดผลิต ${actual.length} แถว ${sum(actual, (r) => r.actual)} ชิ้น (รวม NG)`,
    `- นำเข้า **${recs.length} แถว ${pieces[0]} ชิ้น** (ดี ${sum(recs, (r) => r.okQty)} / NG ${sum(recs, (r) => r.ngQty)}) · แทนที่ของรอบก่อน ${before} แถว`,
    `- ไม่นำเข้า: หา step ไม่ได้ ${skippedRows.length} แถว ${pieces[1]} ชิ้น · C/O ใช้ไม่ได้ ${lostRows.length} แถว ${pieces[2]} ชิ้น · ไม่ใช่เลข SAP/ไม่มี C/O ${outside.length} แถว ${pieces[3]} ชิ้น`,
    `- รวมทุกกลุ่มเท่ากับในไฟล์: ${balanced ? '✅' : '❌'} · อ่านกลับจาก DB ตรง: ${mismatch.length ? '❌' : '✅'}`,
    `- Order: สร้างใหม่ ${fresh.length} (ในนี้ปิดทันที ${fresh.filter((p) => p.close).length}) · มีอยู่แล้ว ${plan.length - fresh.length} (ปิดเพิ่ม ${plan.filter((p) => p.db && p.close && !p.already).length}) · ไม่ได้นำเข้า ${lost.size}`,
    `- ตั้งจุดเริ่ม WIP ${plan.filter((p) => !p.edited && !p.already && p.wip.start > 0).length} ใบ`);
  section('SAP มีปัญหา', sapProblems);
  section('C/O ที่ข้าม', skippedCo);
  section('ปิดเพราะ SAP รับครบ', closed.map((c) => `- ${c.order.batch} ${c.order.model}: สั่ง ${c.order.qty} รับ ${c.order.received}${c.already ? ' (ปิดอยู่แล้ว)' : ''}`));
  const open = plan.filter((p) => !p.close && !p.already);
  section('รุ่น SAP กับ Excel ไม่ตรง', modelDiff);
  section('จำนวนสั่งไม่ตรง', qtyDiff);
  section('ต้องเลือก routing เอง — หลาย Flow เข้ากันเท่ากัน (ตอนนี้ใช้ตัวแรก)',
    open.filter((p) => p.res.tied.length > 1).map((p) => `- ${p.co} ${p.order.model}: ใช้ Flow ${p.res.flow} จาก Flow ${p.res.tied.join(', ')}`));
  section('แถวที่ไม่ได้นำเข้า', skippedRows.map((r) => `- แถว ${r.line} ${r.co} ${r.machine} ${r.step || '(ว่าง)'} ${r.actual} ชิ้น: ${r.reason}`));
  section('คำเตือนต่อใบ', plan.flatMap((p) => p.res.warnings.map((w) => `- ${p.co} ${w}`)));
  section('step ชื่อซ้ำใน routing — ระบบนับยอดตามชื่อ step หลังชื่อเดียวกันอาจถูกนับว่าทำแล้ว',
    open.filter((p) => p.res.wip && p.res.wip.repeated.length).map((p) => `- ${p.co} ${p.order.model}: ${p.res.wip.repeated.join(', ')}`));
  section('ถือว่าผ่านแล้วแม้ยอดน้อยกว่า step หลัง', open.filter((p) => p.res.wip && p.res.wip.assumed.length).map((p) => `- ${p.co}: ${p.res.wip.assumed.join(', ')}`));
  section('ยอดครบถึง step สุดท้ายแล้วแต่ SAP ยังรับไม่ครบ', open.filter((p) => p.res.wip && p.res.wip.allDone).map((p) => `- ${p.co} ${p.order.model}`));
  section('PC ตั้ง WIP/เส้นทางไว้เอง — ไม่ทับ', wipKept);
  section('รายใบที่มียอด', open.filter((p) => p.res.records.length).map((p) => {
    const st = Object.entries(p.res.stats).map(([s, v]) => `${s} ${v.total}${v.ng ? ` (NG ${v.ng})` : ''} @${v.machine}`).join(', ');
    const w = p.res.wip;
    return `- ${p.co} ${p.order.model} สั่ง ${p.order.qty} · ${st} → ${w ? `Flow ${p.res.flow} เริ่ม ${w.startStep}${w.skippedNoData.length ? ` · ถือว่าทำแล้ว: ${w.skippedNoData.join(', ')}` : ''}` : 'ไม่มี routing'}`;
  }));
  return {
    mismatch, closed, plan, open,
    summary: {
      file_rows: actual.length, file_pieces: sum(actual, (r) => r.actual),
      imported_rows: recs.length, imported_pieces: pieces[0], replaced_rows: before,
      unresolved_rows: skippedRows.length, unresolved_pieces: pieces[1],
      skipped_orders: lost.size, outside_rows: outside.length,
      orders_new: fresh.length, orders_existing: plan.length - fresh.length,
      closed: closed.filter((c) => !c.already).length, wip_set: plan.filter((p) => !p.edited && !p.already && p.wip.start > 0).length,
      tied: open.filter((p) => p.res.tied.length > 1).length, sap_problems: sapProblems.length,
    },
  };
}

module.exports = { readRows, splitBatches, prepare, runImport, work, selectIn };
