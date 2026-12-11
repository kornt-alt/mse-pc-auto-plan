#!/usr/bin/env node
// scripts/exportPlantData.js — ดึงข้อมูลจาก DB โรงงานลงไฟล์ JSON ในเครื่องนี้ (จุดพัก)
//
// DB โรงงานกับเครื่อง dev อยู่คนละเครือข่าย จึงเดินข้อมูลเป็นสองขา:
//   1) เครื่องที่ถึง DB โรงงาน:  node scripts/exportPlantData.js --db=MSE      → data/*.json
//   2) ก๊อปโฟลเดอร์ data/ ไปเครื่อง dev แล้ว:  npm run db:setup-dev           → MSE_DEV
//
//   node scripts/exportPlantData.js                         ใช้ DB_SERVER/DB_NAME จาก .env
//   node scripts/exportPlantData.js --server=PLBSG04\SQLEXPRESS --db=MSE    ระบุเอง ไม่ต้องแก้ .env
//   node scripts/exportPlantData.js --out=D:\transfer\mse_data --only=orders,machine_config
//
// **อ่านอย่างเดียว** — มีแต่ SELECT ไม่เขียนอะไรกลับ DB ต้นทางเลย
// ตารางที่ดึง = DATA_TABLES ของ loadDevData.js (list เดียวกัน ฝั่งโหลดจึงรู้จักทุกไฟล์ที่ฝั่งนี้เขียน)
// ⚠️ **ไม่ดึง users / alert_recipients / log** โดยตั้งใจ — ไฟล์นี้ถูกพกข้ามเครื่อง ห้ามมี password hash ติดไป
//
// ทำไม JSON ไม่ใช่ CSV: utils/csv.js แยกบรรทัดก่อนแยกช่อง ข้อความที่มีขึ้นบรรทัดใหม่ (เช่น
// machine_config.comments) จะทำให้แถวแตก และ CSV แยก NULL กับ '' ไม่ได้ — JSON ไม่มีทั้งสองปัญหา
// ดึงครบทุกตารางก่อนค่อยเขียนไฟล์ — ล้มกลางทางไม่ทิ้งไฟล์ครึ่งชุด (ชุดเก่าปนชุดใหม่) ไว้ในโฟลเดอร์
'use strict';

const fs = require('fs');
const path = require('path');
const { DATA_TABLES, loadDbColumns } = require('./loadDevData');

// ---------- ส่วน pure (ทดสอบใน db/__tests__/exportPlantData.test.js) ----------

const pad = (n, w = 2) => String(n).padStart(w, '0');

// driver คืน DATE/DATETIME เป็น Date ที่ "ตัวเลขเวลาไทยอยู่ใน field UTC" (useUTC:true — ดู backend/CLAUDE.md)
// จึงอ่านด้วย getUTC* เท่านั้น ได้ตัวเลขตรงกับที่เก็บใน DB ไม่ว่าเครื่องนี้ตั้ง timezone อะไร
const formatValue = (v, sqlType) => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const d = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
    if (String(sqlType).toLowerCase() === 'date') return d;
    return `${d} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}.${pad(v.getUTCMilliseconds(), 3)}`;
  }
  if (Buffer.isBuffer(v)) return v.toString('base64');
  if (typeof v === 'bigint') return v.toString();
  return v; // string / number / boolean ส่งต่อตามชนิด
};

const buildExportDoc = (table, columns, records, meta) => ({
  table,
  exported_at: meta.exportedAt,
  source: meta.source,
  columns: columns.map((c) => c.name),
  rows: records.map((r) => columns.map((c) => formatValue(r[c.name], c.type))),
});

const parseArgs = (argv) => {
  const valueOf = (name) => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : null;
  };
  const only = valueOf('only');
  return {
    server: valueOf('server'),
    db: valueOf('db'),
    out: valueOf('out') || path.join(__dirname, '..', '..', 'data'),
    only: only ? new Set(only.split(',').map((s) => s.trim()).filter(Boolean)) : null,
  };
};

module.exports = { formatValue, buildExportDoc, parseArgs };

// ---------- ส่วนต่อ DB ----------

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const unknown = opts.only ? [...opts.only].filter((t) => !DATA_TABLES.includes(t)) : [];
  if (unknown.length) {
    console.error(`❌ --only มีตารางที่สคริปต์ไม่รู้จัก: ${unknown.join(', ')}\n   ที่รองรับ: ${DATA_TABLES.join(', ')}`);
    return 1;
  }

  // ต้องตั้งก่อน require config/env — dotenv ไม่ทับตัวแปรที่มีอยู่แล้ว จึงชนะค่าใน .env
  if (opts.server) process.env.DB_SERVER = opts.server;
  if (opts.db) process.env.DB_NAME = opts.db;
  const env = require('../config/env');
  const { query } = require('../db/pool');

  const source = `${env.DB_SERVER}/${env.DB_NAME}`;
  if (/_DEV$/i.test(env.DB_NAME)) {
    console.log(`⚠️ กำลังดึงจาก ${env.DB_NAME} ซึ่งเป็นฐาน dev — ถ้าตั้งใจดึงจากโรงงานให้ใส่ --db=MSE`);
  }
  console.log(`ดึงจาก ${source} (อ่านอย่างเดียว)`);

  const tables = DATA_TABLES.filter((t) => !opts.only || opts.only.has(t));
  const exportedAt = new Date().toISOString();
  const docs = [];
  for (const table of tables) {
    const columns = await loadDbColumns(query, table);
    if (columns.length === 0) {
      console.log(`  - ${table}: ไม่มีตารางนี้ที่ต้นทาง — ข้าม`);
      continue;
    }
    const cols = columns.map((c) => `[${c.name}]`).join(', ');
    const hasId = columns.some((c) => c.name.toLowerCase() === 'id');
    const records = await query(`SELECT ${cols} FROM [${table}]${hasId ? ' ORDER BY [id]' : ''}`);
    docs.push(buildExportDoc(table, columns, records, { exportedAt, source }));
    console.log(`  · ${table}: ${records.length} แถว`);
  }

  fs.mkdirSync(opts.out, { recursive: true });
  for (const doc of docs) {
    fs.writeFileSync(path.join(opts.out, `${doc.table}.json`), JSON.stringify(doc), 'utf8');
  }

  console.log('\n────────────────────────────────────────');
  console.log(`✅ เขียน ${docs.length} ไฟล์ลง ${opts.out}`);
  console.log('   ขั้นต่อไป: ก๊อปโฟลเดอร์นี้ไปเครื่อง dev → npm run db:load-dev (ตรวจ) → npm run db:setup-dev');
  console.log('   ⚠️ ไฟล์มีข้อมูลจริงของโรงงาน — อย่า commit (data/ อยู่ใน .gitignore แล้ว) และลบทิ้งเมื่อไม่ใช้');
  return 0;
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`\n❌ ดึงไม่สำเร็จ — ยังไม่ได้เขียนไฟล์ใด ๆ\n   ${err.message}`);
      console.error('   (เครื่องนี้ต้องอยู่ในเครือข่ายที่ถึง DB โรงงาน)');
      process.exit(1);
    });
}
