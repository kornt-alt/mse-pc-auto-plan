#!/usr/bin/env node
// scripts/loadDevData.js — โหลดข้อมูลจาก data/ ลงฐาน dev
//
// ต้นทางต่อตาราง: `<table>.json` (จาก scripts/exportPlantData.js — แนะนำ) ถ้าไม่มีใช้ `<table>.csv`
// (snapshot เก่าที่ export จาก SSMS) ไฟล์ไม่มีทั้งคู่ = ข้ามตารางนั้น ไม่แตะ
// ทางเดินข้อมูลจริง: DB โรงงาน → (export บนเครื่องที่ถึงโรงงาน) → ก๊อป data/ → เครื่อง dev → สคริปต์นี้
//
//   node scripts/loadDevData.js                  dry-run: อ่านไฟล์ + รายงาน ไม่ต่อ DB
//   node scripts/loadDevData.js --apply          ล้างตาราง แล้วโหลดใหม่ (เก็บ id เดิม)
//   node scripts/loadDevData.js --apply --only=orders,machine_config
//   node scripts/loadDevData.js --dir=D:\path\to\csv
//   node scripts/loadDevData.js --apply --allow-db=MSE_TEST   ปลดล็อก DB ที่ชื่อไม่ลงท้าย _DEV
//
// ใช้คู่กับ ensureSchema.js: `npm run db:setup-dev` = สร้าง schema ครบ แล้วโหลดข้อมูล
//
// ⚠️ **สคริปต์นี้ DELETE ข้อมูลทั้งตาราง** — จึงปฏิเสธทุก DB ที่ชื่อไม่ลงท้าย `_DEV`
// (เช่น `MSE` ของโรงงาน) เว้นแต่ใส่ --allow-db=<ชื่อเดียวกันเป๊ะ>
//
// สิ่งที่ตั้งใจ **ไม่ทำ**:
//   - ไม่แตะ users / alert_recipients / log / plan history (และ exportPlantData ก็ไม่ดึงมา)
//   - ไม่สร้าง ADMIN คนแรก (ยังต้อง INSERT ด้วยมือ — ดู "Don't reintroduce" ใน CLAUDE.md)
//   - ไม่สร้างตาราง/คอลัมน์ — นั่นคืองานของ ensureSchema.js
//
// คอลัมน์: โหลดเฉพาะที่มีทั้งในไฟล์และใน DB — CSV เก่าตามหลัง schema อยู่แล้ว (เช่นไม่มี is_active,
// handling_time, flow_locked) คอลัมน์ที่ไฟล์ไม่มีจึงได้ DEFAULT ของ DDL
// ทั้งชุดอยู่ใน transaction เดียว ล้มตรงไหน rollback กลับเหมือนเดิมทั้งหมด
'use strict';

const fs = require('fs');
const path = require('path');
const { parseCsv, csvHeaders } = require('../utils/csv');

// ลำดับการโหลด (ไม่มี FK จริงระหว่างตารางเหล่านี้ แต่ให้ master มาก่อนเพื่ออ่านง่าย)
// ⚠️ exportPlantData.js ใช้ list นี้ตัวเดียวกัน — เพิ่มตารางที่นี่ = export ตามด้วย
const DATA_TABLES = [
  'product_master',
  'routing_config',
  'machine_config',
  'machine_config_jig', // อ้าง machine_config.id — ใช้ได้เพราะ id ถูกเก็บเดิม (IDENTITY_INSERT)
  'jig_master',
  'calendar_config',
  'master_holidays',
  'issue_date_master',
  'orders',
  'schedule_results',
  'production_records',
  'batch_step_status',
  'system_settings',
];

const DATETIME_TYPES = new Set(['datetime', 'datetime2', 'smalldatetime', 'datetimeoffset']);

// ---------- ส่วน pure (ทดสอบใน db/__tests__/loadDevData.test.js) ----------

// export จาก SSMS เขียน NULL เป็นข้อความ 'NULL' — ทั้งนั้นและช่องว่างคือ null
// คอลัมน์ชนิด datetime: 'YYYY-MM-DD HH:mm:ss' ตีความตาม DATEFORMAT ของ session (dmy = ผิดเดือน)
// จึงเปลี่ยนเป็น ISO 'YYYY-MM-DDTHH:mm:ss' ซึ่ง SQL Server อ่านแบบเดียวเสมอ
const cellValue = (raw, sqlType) => {
  if (raw == null) return null;
  const v = String(raw);
  if (v === '' || v.toUpperCase() === 'NULL') return null;
  if (DATETIME_TYPES.has(String(sqlType || '').toLowerCase())) {
    return v.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/, '$1T$2');
  }
  return v;
};

// ค่าจากไฟล์ JSON: มีชนิดมาแล้ว และแยก null กับ '' ได้ — ห้ามใช้ cellValue (มันทำ '' เป็น null)
const jsonValue = (v, sqlType) => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') return v === '' ? '' : cellValue(v, sqlType) ?? v;
  return v;
};

// เทียบหัวไฟล์กับคอลัมน์ใน DB (case-insensitive) → คอลัมน์ที่โหลด / CSV เกิน / DB มีแต่ CSV ไม่มี
const planColumns = (headers, dbColumns) => {
  const byLower = new Map(dbColumns.map((c) => [c.name.toLowerCase(), c]));
  const load = [];
  const skipped = [];
  for (const h of headers) {
    const col = byLower.get(h.toLowerCase());
    if (col) load.push({ header: h, name: col.name, type: col.type });
    else skipped.push(h);
  }
  const loaded = new Set(load.map((c) => c.name.toLowerCase()));
  const defaulted = dbColumns.filter((c) => !loaded.has(c.name.toLowerCase())).map((c) => c.name);
  return { load, skipped, defaulted };
};

// คืน null = ผ่าน, string = เหตุผลที่ปฏิเสธ
const checkDbGuard = (dbName, allowDb) => {
  if (!dbName) return 'ไม่พบ DB_NAME ใน backend/.env';
  if (/_DEV$/i.test(dbName)) return null;
  if (allowDb && allowDb === dbName) return null;
  return `DB_NAME=${dbName} ไม่ลงท้าย _DEV — สคริปต์นี้ล้างข้อมูลทั้งตาราง จึงไม่ยอมรันกับ DB อื่น` +
    ` (ตั้งใจจริงให้ใส่ --allow-db=${dbName})`;
};

const parseArgs = (argv) => {
  const valueOf = (name) => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : null;
  };
  const only = valueOf('only');
  return {
    apply: argv.includes('--apply'),
    only: only ? new Set(only.split(',').map((s) => s.trim()).filter(Boolean)) : null,
    dir: valueOf('dir') || path.join(__dirname, '..', '..', 'data'),
    allowDb: valueOf('allow-db'),
  };
};

// ---------- ส่วนอ่านไฟล์ / ต่อ DB ----------

// ไฟล์ JSON จาก exportPlantData: { table, exported_at, source, columns: [...], rows: [[...], ...] }
// → รูปเดียวกับ CSV ({headers, rows: [{col: value}]}) ให้ส่วนโหลดใช้ทางเดียวกัน
const fromExportJson = (doc) => {
  if (!doc || !Array.isArray(doc.columns) || !Array.isArray(doc.rows)) {
    throw new Error('รูปไฟล์ JSON ไม่ถูกต้อง (ต้องมี columns และ rows)');
  }
  const headers = doc.columns;
  const rows = doc.rows.map((arr) => Object.fromEntries(headers.map((h, i) => [h, arr[i] ?? null])));
  return { headers, rows };
};

// JSON ชนะ CSV เสมอ — export ใหม่วางทับโฟลเดอร์เดิมได้โดยไม่ต้องลบ CSV เก่า
const readDataFiles = (dir, tables) =>
  tables.map((table) => {
    const jsonFile = path.join(dir, `${table}.json`);
    const csvFile = path.join(dir, `${table}.csv`);
    if (fs.existsSync(jsonFile)) {
      let doc;
      try {
        doc = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
      } catch (err) {
        throw new Error(`${jsonFile}: อ่าน JSON ไม่ได้ — ${err.message}`);
      }
      return { table, file: jsonFile, source: 'json', exportedAt: doc.exported_at, ...fromExportJson(doc) };
    }
    if (fs.existsSync(csvFile)) {
      const buf = fs.readFileSync(csvFile);
      return { table, file: csvFile, source: 'csv', headers: csvHeaders(buf), rows: parseCsv(buf) };
    }
    return { table, missing: true };
  });

const loadDbColumns = async (query, table) =>
  query(
    `SELECT c.name, t.name AS type, c.is_identity
       FROM sys.columns c JOIN sys.types t ON c.user_type_id = t.user_type_id
      WHERE c.object_id = OBJECT_ID(@table)
      ORDER BY c.column_id`,
    { table },
  );

// INSERT แบบ chunk (กติกาเดียวกับ db/bulk.js — ~2100 params ต่อ statement)
// ⚠️ ทำไมไม่ใช้ bulkInsert ตรง ๆ: driver ส่งทุก request.query() ผ่าน sp_executesql และ SET ที่ตั้งข้างใน
// dynamic SQL **หายทันทีที่คำสั่งนั้นจบ** — `SET IDENTITY_INSERT ON` ที่ยิงแยกคำสั่งจึงไม่มีผลกับ INSERT
// ถัดไป (เจอจริงบน dev 2026-12-11: "Cannot insert explicit value for identity column")
// ต้องให้ ON + INSERT + OFF อยู่ใน text เดียวกันทุก chunk
const buildInsertBatches = (table, columns, rows, { identity = false } = {}) => {
  const batches = [];
  if (rows.length === 0) return batches;
  const chunkSize = Math.max(1, Math.floor(2000 / columns.length));
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const params = {};
    const values = chunk
      .map((row, r) => `(${columns.map((_, ci) => {
        const p = `p${r}_${ci}`;
        params[p] = row[ci];
        return `@${p}`;
      }).join(',')})`)
      .join(',');
    let text = `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values};`;
    if (identity) text = `SET IDENTITY_INSERT ${table} ON; ${text} SET IDENTITY_INSERT ${table} OFF;`;
    batches.push({ text, params });
  }
  return batches;
};

module.exports = {
  DATA_TABLES, cellValue, jsonValue, planColumns, checkDbGuard, parseArgs, fromExportJson, loadDbColumns,
  buildInsertBatches,
};

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const unknown = opts.only ? [...opts.only].filter((t) => !DATA_TABLES.includes(t)) : [];
  if (unknown.length) {
    console.error(`❌ --only มีตารางที่สคริปต์ไม่รู้จัก: ${unknown.join(', ')}\n   ที่รองรับ: ${DATA_TABLES.join(', ')}`);
    return 1;
  }
  const tables = DATA_TABLES.filter((t) => !opts.only || opts.only.has(t));

  console.log(`อ่านไฟล์จาก ${opts.dir}`);
  const files = readDataFiles(opts.dir, tables);
  for (const f of files) {
    if (f.missing) console.log(`  - ${f.table}: ไม่มีไฟล์ — ข้าม (ไม่แตะตารางนี้)`);
    else console.log(`  · ${f.table}: ${f.rows.length} แถว  [${f.source}${f.exportedAt ? ` ${f.exportedAt}` : ''}]`);
  }
  const present = files.filter((f) => !f.missing);

  // dry-run อ่าน .env แค่เพื่อรายงาน guard — ไม่ require config/env.js ที่ process.exit ถ้า .env ไม่ครบ
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const guard = checkDbGuard(process.env.DB_NAME, opts.allowDb);

  if (!opts.apply) {
    console.log(`\nDB เป้าหมาย: ${process.env.DB_NAME || '(ยังไม่ตั้ง)'} — ${guard ? `⚠️ ${guard}` : 'ผ่าน guard _DEV'}`);
    console.log('dry-run: ยังไม่แตะ DB — ใส่ --apply เพื่อล้างแล้วโหลดจริง');
    return 0;
  }
  // โหมดจริงตรวจซ้ำกับค่าที่ db/pool.js จะใช้ต่อจริง (config/env.js) ไม่ใช่ process.env
  const realGuard = checkDbGuard(require('../config/env').DB_NAME, opts.allowDb);
  if (realGuard) {
    console.error(`\n❌ ${realGuard}`);
    return 1;
  }

  const { query, transaction } = require('../db/pool');
  const { TABLES } = require('./schemaSpec');

  // วางแผนคอลัมน์ก่อนเปิด transaction — ตารางที่ยังไม่มีให้ไปรัน db:apply ก่อน
  const plans = [];
  for (const f of present) {
    const dbCols = await loadDbColumns(query, f.table);
    if (dbCols.length === 0) {
      console.error(`\n❌ ไม่มีตาราง ${f.table} ใน DB — รัน npm run db:apply ก่อน`);
      return 1;
    }
    const cols = planColumns(f.headers, dbCols);
    const hasIdentity = dbCols.some((c) => c.is_identity);
    const identityLoaded = cols.load.some((c) => dbCols.find((d) => d.name === c.name)?.is_identity);
    plans.push({ ...f, cols, identity: hasIdentity && identityLoaded });
  }

  const has = (name) => plans.some((p) => p.table === name);
  const loadsMachineConfig = has('machine_config');
  const jigSeed = TABLES.find((t) => t.table === 'jig_master')?.seed?.sql;
  const exists = async (t, name) => (await t.query(`SELECT OBJECT_ID('${name}') AS id`))[0].id != null;

  await transaction(async (t) => {
    // จิ๊กเสริมอ้าง machine_config.id — ไม่มีไฟล์ของมันมาด้วย = แถวเดิมชี้ id ชุดเก่า ต้องล้างทิ้ง
    // (มีไฟล์มาด้วยก็ถูกล้างแล้วโหลดใหม่ในลูปตามปกติ)
    if (loadsMachineConfig && !has('machine_config_jig') && (await exists(t, 'machine_config_jig'))) {
      await t.query('DELETE FROM machine_config_jig');
      console.log('\n  - ล้าง machine_config_jig (อ้าง id ของ machine_config ชุดเก่า)');
    }
    for (const p of plans) {
      const columns = p.cols.load.map((c) => `[${c.name}]`);
      const conv = p.source === 'json' ? jsonValue : cellValue;
      const rows = p.rows.map((r) => p.cols.load.map((c) => conv(r[c.header], c.type)));
      await t.query(`DELETE FROM [${p.table}]`);
      for (const b of buildInsertBatches(`[${p.table}]`, columns, rows, { identity: p.identity })) {
        await t.query(b.text, b.params);
      }
      if (p.identity) await t.query(`DBCC CHECKIDENT ('${p.table}', RESEED) WITH NO_INFOMSGS`);
      console.log(`  + ${p.table}: ${rows.length} แถว`);
      if (p.cols.skipped.length) console.log(`      ข้ามคอลัมน์ที่ DB ไม่มี: ${p.cols.skipped.join(', ')}`);
      if (p.cols.defaulted.length) console.log(`      ใช้ค่า default: ${p.cols.defaulted.join(', ')}`);
    }
    // ไม่มีไฟล์ jig_master (เช่น CSV เก่า) → seed จาก machine_config แทน ไม่งั้นดรอปดาวน์จิ๊กว่าง
    if (loadsMachineConfig && !has('jig_master') && jigSeed && (await exists(t, 'jig_master'))) {
      await t.query('DELETE FROM jig_master');
      await t.query(jigSeed);
      console.log('  + jig_master: seed ใหม่จาก machine_config');
    }
  });

  console.log('\n────────────────────────────────────────');
  console.log('✅ โหลดเสร็จ (commit แล้ว)');
  if (plans.some((p) => p.table === 'batch_step_status' && p.source === 'csv')) {
    console.log('⚠️ data/batch_step_status.csv (ตัวเก่า) มีภาษาไทยเสียเป็น ??? มาตั้งแต่ตอน export — ใช้ exportPlantData.js ดึงใหม่จะได้ของจริง');
  }
  const mc = plans.find((p) => p.table === 'machine_config');
  const mcj = plans.find((p) => p.table === 'machine_config_jig');
  if (mc && mcj && mc.source !== mcj.source) {
    console.log('⚠️ machine_config กับ machine_config_jig มาจากไฟล์คนละชุด — id อาจไม่ตรงกัน จิ๊กเสริมอาจผูกผิดแถว');
  }
  const users = (await query("SELECT CASE WHEN OBJECT_ID('users') IS NULL THEN -1 ELSE (SELECT COUNT(*) FROM users) END AS n"))[0].n;
  if (users === 0) {
    console.log('⚠️ ตาราง users ว่าง — login ไม่ได้จนกว่าจะ INSERT ADMIN คนแรกด้วยมือ (สคริปต์นี้ตั้งใจไม่สร้าง user)');
  }
  return 0;
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`\n❌ โหลดไม่สำเร็จ — rollback แล้ว ข้อมูลใน DB เหมือนก่อนรัน\n   ${err.message}`);
      process.exit(1);
    });
}
