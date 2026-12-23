#!/usr/bin/env node
// tools/routing_import/importProductMaster.js — เพิ่มรุ่นที่มี routing แต่ยังไม่มีใน product_master
// คำอธิบาย (description) เอาจากคอลัมน์ Spec ของชีท 'd (2)' ใน Job ticket (ItemCode = model)
//
// ⚠️ เพิ่มอย่างเดียว ไม่ลบ ไม่แก้แถวเดิม — ต่างจากหน้า Import (POST /upload/product_master) ที่
//    DELETE ทั้งตารางแล้วใส่ใหม่ ไฟล์จึงต้องครบทุกรุ่น ไม่งั้นรุ่นเดิมหายเงียบ ๆ
// setup_group = ชื่อรุ่น — ตรงกับแถวเดิมทั้ง 92 แถว และเท่ากับค่าที่ engine ใช้อยู่แล้วเมื่อไม่มีแถว
//   (planBuilder.js: setup_group ว่าง → model) แผนจึงไม่เปลี่ยน · dept_code/product_code เว้นว่าง
//
// ต้องรันจากโฟลเดอร์ backend:
//   cd backend
//   node ../tools/routing_import/importProductMaster.js            dry-run: นับว่าจะเพิ่มกี่รุ่น
//   node ../tools/routing_import/importProductMaster.js --apply    เขียนจริง (transaction เดียว)
//   --xlsm=<path>       (default ../data/rounting_update/Job ticket sheet update_Rev.A.xlsm)
//   --allow-db=<ชื่อ>   ปลดล็อก DB ที่ชื่อไม่ลงท้าย _DEV
'use strict';

const fs = require('fs');
const path = require('path');

const backend = path.resolve(process.cwd());
const req = (p) => require(path.join(backend, p));
const args = process.argv.slice(2);
const valueOf = (n) => { const h = args.find((a) => a.startsWith(`--${n}=`)); return h ? h.slice(n.length + 3) : null; };
const APPLY = args.includes('--apply');
const XLSM = valueOf('xlsm') || path.join(backend, '..', 'data', 'rounting_update', 'Job ticket sheet update_Rev.A.xlsm');

// ItemCode → Spec (แถวแรกที่ Spec ไม่ว่าง) — pure
function specByModel(rows) {
  const out = new Map();
  for (const r of rows) {
    const model = String(r.ItemCode ?? '').trim();
    const spec = String(r.Spec ?? '').trim();
    if (model && spec && !out.has(model)) out.set(model, spec);
  }
  return out;
}

async function main() {
  if (!fs.existsSync(path.join(backend, 'config', 'env.js'))) {
    console.error('❌ ต้องรันจากโฟลเดอร์ backend');
    return 1;
  }
  const env = req('config/env');
  const allow = valueOf('allow-db');
  if (APPLY && !/_DEV$/i.test(env.DB_NAME) && allow !== env.DB_NAME) {
    console.error(`❌ DB_NAME=${env.DB_NAME} ไม่ลงท้าย _DEV — ใส่ --allow-db=${env.DB_NAME} ถ้าตั้งใจ`);
    return 1;
  }
  const XLSX = req('node_modules/xlsx');
  const { query, transaction } = req('db/pool');
  const { bulkInsert } = req('db/bulk');

  const wb = XLSX.readFile(XLSM, { sheets: ['d (2)'] });
  const specs = specByModel(XLSX.utils.sheet_to_json(wb.Sheets['d (2)'], { defval: '' }));

  const missing = (await query(
    `SELECT DISTINCT r.model FROM routing_config r
      WHERE NOT EXISTS (SELECT 1 FROM product_master p WHERE p.model = r.model)`
  )).map((r) => r.model);
  const rows = missing.map((m) => [m, specs.get(m) ?? null, m]);
  const noSpec = rows.filter((r) => !r[1]).map((r) => r[0]);

  console.log(`DB: ${env.DB_NAME}`);
  console.log(`รุ่นที่มี routing แต่ไม่มีใน product_master: ${missing.length}`);
  console.log(`  มี Spec ใน job ticket: ${missing.length - noSpec.length} · ไม่มี (description ว่าง): ${noSpec.length}${noSpec.length ? ` — ${noSpec.slice(0, 10).join(', ')}${noSpec.length > 10 ? ' …' : ''}` : ''}`);
  console.log('  ตัวอย่าง:', rows.slice(0, 3).map((r) => `${r[0]} = ${r[1]}`).join(' | '));

  if (!APPLY) {
    console.log('\n(dry-run) ยังไม่เขียน — ใส่ --apply เพื่อเพิ่มจริง');
    return 0;
  }
  await transaction((t) => bulkInsert(t, 'product_master', ['model', 'description', 'setup_group'], rows));
  const n = await query('SELECT COUNT(*) AS n FROM product_master');
  console.log(`\n✅ เพิ่ม ${rows.length} รุ่น · product_master มี ${n[0].n} แถว`);
  return 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code)).catch((e) => { console.error('❌', e.message); process.exit(1); });
}

module.exports = { specByModel };
