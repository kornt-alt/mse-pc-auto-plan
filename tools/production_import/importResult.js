#!/usr/bin/env node
// นำยอดผลิตเข้าระบบแบบสคริปต์ — ทางหลักคือหน้า Import (การ์ด "Production Result") ใช้กติกาชุดเดียวกัน
//   ข้อดีของสคริปต์: จำลองแผนให้ดูด้วย · ใช้ sap_orders.json จาก fetchSap.js · อ่าน backend/.env
//
//   node tools/production_import/importResult.js           ซ้อม: ทำจริงใน transaction, อ่านกลับ, จำลองแผน แล้ว **ยกเลิกทั้งหมด**
//   node tools/production_import/importResult.js --apply   บันทึกจริงเมื่อยอดอ่านกลับตรงเท่านั้น
//     --xlsx=<path> --sap=<sap_orders.json> --out=<โฟลเดอร์> --allow-db=<ชื่อ DB ที่ไม่ลงท้าย _DEV>
// ⚠️ แม้แต่รอบซ้อมก็ล็อกตาราง orders/production_records ไว้ระหว่างรัน — อย่ารันพร้อมกับที่คนกำลังวางแผน/ยิงยอด
// ผลลัพธ์ใน out/: report_2_import.md, closed_orders.xlsx, not_sap_orders.xlsx
'use strict';

const fs = require('fs');
const path = require('path');
const io = require('./io');

const BACKEND = path.join(io.ROOT, 'backend');
const req = (p) => require(path.join(BACKEND, p));
const { str, upper } = req('utils/productionImport');

// query หลายตัวพร้อมกันบน transaction เดียวไม่ได้ — ต่อคิวให้
function serialize(fn) {
  let tail = Promise.resolve();
  return (...a) => {
    const p = tail.then(() => fn(...a));
    tail = p.catch(() => {});
    return p;
  };
}

async function main() {
  const args = io.parseArgs();
  const apply = args.apply === true;
  const out = io.outDir(args);
  const md = ['# รายงานขั้นที่ 2: นำเข้า Order + ยอดผลิต', ''];
  let code = 0;
  let pool = null;
  try {
    // config/env.js process.exit ทันทีถ้าไม่มีค่า — เช็คก่อนเพื่อให้รายงานยังถูกเขียน
    if (!fs.existsSync(path.join(BACKEND, '.env'))) throw new Error('ไม่พบ backend/.env');
    process.chdir(BACKEND);
    const env = req('config/env');
    md.push(`- เวลา: ${io.stamp()} · โหมด: **${apply ? 'APPLY (บันทึกจริง)' : 'ซ้อม (ยกเลิกท้ายรอบ)'}** · DB: ${env.DB_NAME} @ ${env.DB_SERVER}`);
    if (!/_DEV$/i.test(env.DB_NAME) && args['allow-db'] !== env.DB_NAME) {
      throw new Error(`DB_NAME=${env.DB_NAME} ไม่ลงท้าย _DEV — ใส่ --allow-db=${env.DB_NAME} ถ้าตั้งใจ`);
    }
    const service = req('services/productionImportService');
    const xlsx = io.xlsxPath(args);
    const rows = service.readRows(fs.readFileSync(xlsx));
    const sapFile = path.resolve(io.CWD, args.sap || path.join(out, 'sap_orders.json'));
    if (!fs.existsSync(sapFile)) throw new Error(`ไม่พบ ${sapFile} — รัน fetchSap.js ก่อน แล้วก๊อปไฟล์มาไว้ที่นี่`);
    const sap = JSON.parse(fs.readFileSync(sapFile, 'utf8'));
    md.push(`- Excel: ${path.basename(xlsx)} (${rows.length} แถว) · SAP ดึงเมื่อ ${sap.fetchedAt}`);

    pool = req('db/pool');
    const realQuery = pool.query;
    let r;
    try {
      r = await service.runImport({
        transaction: (fn) => pool.transaction((t) => fn({ query: serialize(t.query) })),
        rows, sapResults: sap.results, apply,
        hook: async (result, lines, section, q) => {
          // schedulerService จับ query ตอน require → เปลี่ยนก่อนแล้วค่อยโหลด ให้เห็นข้อมูลที่ยังไม่ commit
          // (ทำได้เฉพาะใน process ของสคริปต์ — ห้ามทำแบบนี้ใน server)
          pool.query = q;
          await simulate(result, lines, section);
        },
      });
    } finally {
      pool.query = realQuery;
    }
    md.push(...r.md);
    if (!r.ok) throw new Error('ยอดที่อ่านกลับจาก DB ไม่ตรงกับที่ตั้งใจเขียน');
    md.splice(2, 0, r.committed ? '> ✅ **บันทึกลง DB แล้ว** — ขั้นต่อไป: กด Replan ที่หน้า Orders' : '> 🟡 **ซ้อมผ่าน ยังไม่บันทึกอะไร** — ถ้ารายงานโอเค รันซ้ำพร้อม `--apply`', '');
    io.writeXlsx(path.join(out, 'closed_orders.xlsx'), r.sheets.closed);
    io.writeXlsx(path.join(out, 'not_sap_orders.xlsx'), r.sheets.not_sap);
  } catch (err) {
    code = 1;
    md.splice(2, 0, '> ❌ **ไม่สำเร็จ ไม่มีอะไรถูกบันทึก**', '');
    md.push('', '## พังกลางทาง', '```', err.stack || String(err), '```');
  } finally {
    const report = path.join(out, 'report_2_import.md');
    fs.writeFileSync(report, `${md.join('\n')}\n`);
    console.log(md.slice(0, 32).join('\n'));
    console.log(`\n${code ? '❌' : '✅'} รายงานเต็ม: ${report}`);
    if (pool) await pool.getPool().then((p) => p.close()).catch(() => {});
  }
  return code;
}

// จำลอง Replan บนข้อมูลที่เพิ่งเขียน (ไม่บันทึกแผน) — step ก่อนจุดเริ่มต้องไม่โผล่ในแผน
async function simulate(result, md, section) {
  let sim;
  try {
    sim = await req('services/schedulerService').run(true, { isSimulation: true });
  } catch (err) {
    md.push('', '## จำลองแผน', `- ⚠️ จำลองไม่ได้: ${err.message} (ไม่กระทบการนำเข้า)`);
    return;
  }
  const data = sim.data || [];
  const byBatch = new Map(result.open.map((p) => [p.co, p]));
  const bad = new Set();
  const seen = new Set();
  for (const d of data) {
    const co = str(d.Batch ?? d.batch);
    const p = byBatch.get(co);
    if (!p) continue;
    seen.add(co);
    const w = p.res.wip;
    if (!w || p.edited || w.start === 0) continue;
    const name = upper(d.ProcessName ?? d.process ?? d.step).replace(/^SETUP[-\s]*/, '');
    const idx = d.StepIndex ?? d.step_index ?? d.stepIndex;
    if (idx !== undefined ? Number(idx) < w.start : !p.res.steps.slice(w.start).includes(name)) bad.add(`- ${co}: ${name} (ควรเริ่ม ${w.startStep})`);
  }
  result.simBad = bad.size;
  md.push('', '## จำลองแผน', `- ${str(sim.message)}`, `- แถวแผน ${data.length} · C/O จากไฟล์นี้ที่อยู่ในแผน ${seen.size} ใบ (งานที่ถูกรวม PACK ไม่นับ)`,
    `- step ที่ทำเสร็จแล้วถูกวางซ้ำ: ${bad.size ? `❌ ${bad.size}` : '✅ ไม่มี'}`,
    `- วางไม่ลง: ${(sim.unplanned || []).length} ใบ${sim.capacity_warning ? ` · ปฏิทินถึง ${sim.capacity_warning.last_calendar_date}` : ''}`);
  if (data[0]) md.push(`- key ของแถวแผน: ${Object.keys(data[0]).join(', ')}`);
  section('step ที่ถูกวางซ้ำ', [...bad]);
  const reasons = {};
  for (const u of sim.unplanned || []) reasons[u.reason] = (reasons[u.reason] || 0) + 1;
  section('สาเหตุที่วางไม่ลง', Object.entries(reasons).map(([k, v]) => `- ${k}: ${v} ใบ`));
}

if (require.main === module) main().then((c) => { process.exitCode = c; });
