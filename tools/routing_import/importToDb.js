#!/usr/bin/env node
// tools/routing_import/importToDb.js — เขียน routing_import.xlsx + machines_import.xlsx ลง DB ตรง ๆ
// ทำแบบเดียวกับหน้า Import โหมด replace_models (POST /upload/routing + /upload/machines):
// ลบเฉพาะ model ที่อยู่ในไฟล์ (routing_config, machine_config, machine_config_jig ของแถวนั้น) แล้วใส่ใหม่
// ทั้งสองตารางใน transaction เดียว — ล้มกลางทาง rollback ทั้งคู่ · model อื่นไม่ถูกแตะ
//
// ต้องรันจากโฟลเดอร์ backend (config/env.js อ่าน .env จาก cwd):
//   cd backend
//   node ../tools/routing_import/importToDb.js                 dry-run: นับว่าจะลบ/ใส่เท่าไหร่
//   node ../tools/routing_import/importToDb.js --apply         เขียนจริง
//   --dir=<โฟลเดอร์ที่มีไฟล์ทั้งสอง> (default ../data/rounting_update/out)
//   --allow-db=<ชื่อ>  ปลดล็อก DB ที่ชื่อไม่ลงท้าย _DEV (เช่นตอนลงโรงงานจริง — ตั้งใจเท่านั้น)
'use strict';

const fs = require('fs');
const path = require('path');

const backend = path.resolve(process.cwd());
const req = (p) => require(path.join(backend, p));

const args = process.argv.slice(2);
const valueOf = (n) => { const h = args.find((a) => a.startsWith(`--${n}=`)); return h ? h.slice(n.length + 3) : null; };
const APPLY = args.includes('--apply');
const DIR = valueOf('dir') || path.join(backend, '..', 'data', 'rounting_update', 'out');

async function main() {
  if (!fs.existsSync(path.join(backend, 'config', 'env.js'))) {
    console.error('❌ ต้องรันจากโฟลเดอร์ backend');
    return 1;
  }
  const env = req('config/env');
  const { checkDbGuard } = req('scripts/loadDevData');
  const guard = checkDbGuard(env.DB_NAME, valueOf('allow-db'));
  if (guard) {
    console.error(`❌ ${guard}`);
    return 1;
  }
  const { parseUpload } = req('utils/csv');
  const { pyFloat } = req('scheduler/pyUtils');
  const { query, transaction } = req('db/pool');
  const { bulkInsert } = req('db/bulk');
  const { nowBangkokString } = req('utils/dates');

  const read = (f) => parseUpload({ originalname: f, buffer: fs.readFileSync(path.join(DIR, f)), mimetype: '' });
  const f0 = (v) => { const t = String(v ?? '').trim(); return t ? pyFloat(t) : 0; };
  const i0 = (v) => Math.trunc(f0(v));
  const t0 = (v) => String(v ?? '').trim();

  const routing = read('routing_import.xlsx').filter((r) => t0(r.Model))
    .map((r) => [t0(r.Model), i0(r.FlowIndex), i0(r.StepIndex), t0(r.StepName), t0(r.SetupGroup)]);
  const machinesRaw = read('machines_import.xlsx').filter((r) => t0(r.Model));

  const colExists = async (c) => (await query(`SELECT COL_LENGTH('machine_config','${c}') AS n`))[0].n != null;
  const hasComments = await colExists('comments');
  const hasHandling = await colExists('handling_time');
  const hasJigTable = (await query("SELECT OBJECT_ID('machine_config_jig') AS id"))[0].id != null;
  const mCols = ['model', 'flow_index', 'step_index', 'alternative_index', 'machine', 'cycle_time', 'setup_time', 'jig_id'];
  if (hasComments) mCols.push('comments');
  if (hasHandling) mCols.push('handling_time');
  const machines = machinesRaw.map((r) => {
    const row = [t0(r.Model), i0(r.FlowIndex), i0(r.StepIndex), i0(r.AlternativeIndex), t0(r.Machine),
      f0(r.CycleTime), f0(r.SetupTime), t0(r.JigID) || '-'];
    if (hasComments) row.push(t0(r.Comments));
    if (hasHandling) row.push(f0(r.HandlingTime));
    return row;
  });

  const models = [...new Set([...routing.map((r) => r[0]), ...machines.map((r) => r[0])])];
  const inChunks = async (fn) => {
    for (let i = 0; i < models.length; i += 1000) {
      const p = {};
      const inc = models.slice(i, i + 1000).map((m, k) => { p[`m${k}`] = m; return `@m${k}`; }).join(',');
      await fn(inc, p);
    }
  };

  let delR = 0;
  let delM = 0;
  await inChunks(async (inc, p) => {
    delR += (await query(`SELECT COUNT(*) AS n FROM routing_config WHERE model IN (${inc})`, p))[0].n;
    delM += (await query(`SELECT COUNT(*) AS n FROM machine_config WHERE model IN (${inc})`, p))[0].n;
  });

  console.log(`DB: ${env.DB_SERVER}/${env.DB_NAME}`);
  console.log(`ไฟล์: ${DIR}`);
  console.log(`  ${models.length} model · routing ใส่ ${routing.length} (ลบของเดิม ${delR}) · machine ใส่ ${machines.length} (ลบของเดิม ${delM})`);
  console.log(`  คอลัมน์ machine_config: ${mCols.join(', ')}`);
  if (!APPLY) {
    console.log('\ndry-run: ยังไม่เขียน — ใส่ --apply เพื่อเขียนจริง');
    return 0;
  }

  await transaction(async (t) => {
    if (hasJigTable) {
      await inChunks((inc, p) => t.query(
        `DELETE FROM machine_config_jig WHERE machine_config_id IN (SELECT id FROM machine_config WHERE model IN (${inc}))`, p));
    }
    await inChunks((inc, p) => t.query(`DELETE FROM machine_config WHERE model IN (${inc})`, p));
    await inChunks((inc, p) => t.query(`DELETE FROM routing_config WHERE model IN (${inc})`, p));
    await bulkInsert(t, 'routing_config', ['model', 'flow_index', 'step_index', 'step_name', 'setup_group'], routing);
    await bulkInsert(t, 'machine_config', mCols, machines);
  });

  // ป้าย "แผนเก่า" บนหน้า Orders — เหมือนที่ /upload/* เรียก markEdit() (ถ้าตารางมีคอลัมน์นี้)
  if ((await query("SELECT COL_LENGTH('system_settings','last_edit_at') AS n"))[0].n != null) {
    await query('UPDATE system_settings SET last_edit_at = @t WHERE id = 1', { t: nowBangkokString() });
  }

  const after = await query(
    'SELECT (SELECT COUNT(DISTINCT model) FROM routing_config) AS r_models, (SELECT COUNT(*) FROM routing_config) AS r_rows,' +
    ' (SELECT COUNT(DISTINCT model) FROM machine_config) AS m_models, (SELECT COUNT(*) FROM machine_config) AS m_rows');
  console.log('\n✅ เขียนแล้ว (commit)');
  console.log(`  routing_config: ${after[0].r_models} model / ${after[0].r_rows} แถว · machine_config: ${after[0].m_models} model / ${after[0].m_rows} แถว`);
  console.log('  ⚠️ backend ที่รันอยู่ต้อง restart เพื่ออ่าน SCHED_DAY_UNIT_KEYWORDS ใหม่ (ป้ายแผนเก่าในหน้าจอก็อ่านจากหน่วยความจำ)');
  return 0;
}

main().then((c) => process.exit(c)).catch((e) => {
  console.error(`\n❌ ไม่สำเร็จ — rollback แล้ว DB เหมือนก่อนรัน\n   ${e.message}`);
  process.exit(1);
});
