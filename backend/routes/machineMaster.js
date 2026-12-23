// routes/machineMaster.js — ทะเบียนเครื่องจักร (machine_master, 2026-12-22)
// mount ที่ /api → GET/PUT/DELETE /machine-master, POST /machine-master/register-all
//
// หน่วยของเครื่อง (DAY = lead time วัน / MINUTE = นาที/ชิ้น กิน capacity) — engine อ่านผ่าน
// services/machineUnitService.js ทุกครั้งที่วางแผน (ไม่ต้อง restart) · เครื่องที่ไม่มีแถว = keyword ใน .env
// ⚠️ ชื่อเครื่องอยู่ใน body / query ไม่ใช่ path — ชื่อจริงมีช่องว่างและจุด ("BLACKENING C.C.S")
// ⚠️ ไม่มีสวิตช์เปิด/ปิดเครื่องโดยตั้งใจ — มี machine_config.is_active รายแถว + ปฏิทิน 0 แล้ว ห้ามสร้างกลไกที่สอง
// ⚠️ ตารางเป็น DDL รันมือ (npm run db:apply) — ไม่มีตาราง: GET ยังตอบ (has_table:false), เขียน = 503
'use strict';

const express = require('express');
const { query, execute, transaction } = require('../db/pool');
const { verifyToken, requireRole } = require('../middleware/auth');
const { sendError } = require('../middleware/errorHandler');
const { markEditOnSuccess } = require('../middleware/markEdit');
const { DAY_UNIT_KEYWORDS } = require('../config/constants');
const { UNITS, hasMachineMaster } = require('../services/machineUnitService');
const { summarizeMachines, registerAllRows } = require('../utils/machineMaster');
const { nowBangkok, getFactoryDate } = require('../utils/dates');

const router = express.Router();
const readRoles = requireRole('ADMIN', 'PLANNER', 'MFG');
const writeRoles = requireRole('ADMIN', 'PLANNER');

const NAME_MAX = 100;
const NOTE_MAX = 255;
const clean = (v, max) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
const actor = (req) => (req.user && req.user.username ? String(req.user.username).slice(0, 100) : null);

const NO_TABLE = 'ยังไม่ได้สร้างตาราง machine_master ในฐานข้อมูล — รัน npm run db:apply ที่ backend (หรือ SQL ใน CHANGELOG.md)';
const ensureTable = async (res) => {
  if (await hasMachineMaster()) return true;
  res.status(503).json({ message: NO_TABLE });
  return false;
};

async function loadSummary(hasTable) {
  const today = getFactoryDate(nowBangkok());
  const [configRows, masterRows, calendarRows] = await Promise.all([
    query(
      `SELECT m.machine, m.model, r.step_name
         FROM machine_config m
         OUTER APPLY (SELECT TOP 1 rc.step_name FROM routing_config rc
                       WHERE rc.model = m.model AND rc.flow_index = m.flow_index
                         AND rc.step_index = m.step_index ORDER BY rc.id) r`
    ),
    hasTable
      ? query('SELECT machine, unit, machine_group, note, updated_at, updated_by FROM machine_master')
      : Promise.resolve([]),
    query(
      `SELECT machine, MAX(date) AS last_date,
              SUM(CASE WHEN date >= @today AND available_time > 0 THEN 1 ELSE 0 END) AS days_ahead
         FROM calendar_config GROUP BY machine`,
      { today }
    ),
  ]);
  return summarizeMachines({ configRows, masterRows, calendarRows, keywords: DAY_UNIT_KEYWORDS });
}

// GET /api/machine-master — ทุกเครื่องใน routing + ทะเบียน
router.get('/machine-master', verifyToken, readRoles, async (req, res) => {
  try {
    const hasTable = await hasMachineMaster();
    const rows = await loadSummary(hasTable);
    res.json({ has_table: hasTable, keywords: DAY_UNIT_KEYWORDS, rows });
  } catch (err) {
    sendError(req, res, err);
  }
});

// PUT /api/machine-master — ลงทะเบียน/แก้ { machine, unit, machine_group?, note? }
router.put('/machine-master', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const machine = clean(req.body?.machine, NAME_MAX);
    const unit = String(req.body?.unit ?? '').trim().toUpperCase();
    if (!machine) return res.status(400).json({ message: 'ต้องระบุชื่อเครื่อง' });
    if (!UNITS.includes(unit)) return res.status(400).json({ message: 'หน่วยต้องเป็น MINUTE หรือ DAY' });
    if (!(await ensureTable(res))) return;
    // MERGE คำสั่งเดียว — กันสองคนกดพร้อมกัน (แบบเดียวกับ issue_date_master)
    await execute(
      `MERGE machine_master AS t
       USING (SELECT @machine AS machine) AS s ON t.machine = s.machine
       WHEN MATCHED THEN UPDATE SET unit = @unit, machine_group = @grp, note = @note,
                                    updated_at = SYSDATETIME(), updated_by = @by
       WHEN NOT MATCHED THEN INSERT (machine, unit, machine_group, note, updated_by)
                             VALUES (@machine, @unit, @grp, @note, @by);`,
      {
        machine, unit,
        grp: clean(req.body?.machine_group, NAME_MAX),
        note: clean(req.body?.note, NOTE_MAX),
        by: actor(req),
      }
    );
    res.json({ message: `บันทึก ${machine} แล้ว — มีผลกับแผนรอบถัดไป` });
  } catch (err) {
    sendError(req, res, err);
  }
});

// DELETE /api/machine-master?machine=... — เอาออกจากทะเบียน = กลับไปใช้ keyword ใน .env
router.delete('/machine-master', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const machine = clean(req.query?.machine, NAME_MAX);
    if (!machine) return res.status(400).json({ message: 'ต้องระบุชื่อเครื่อง' });
    if (!(await ensureTable(res))) return;
    const n = await execute('DELETE FROM machine_master WHERE machine = @machine', { machine });
    if (!n) return res.status(404).json({ message: `ไม่พบ ${machine} ในทะเบียน` });
    res.json({ message: `เอา ${machine} ออกจากทะเบียนแล้ว — กลับไปใช้ keyword ใน .env` });
  } catch (err) {
    sendError(req, res, err);
  }
});

// POST /api/machine-master/register-all — ลงทะเบียนทุกเครื่องที่ยังไม่มีแถว ด้วยหน่วยตาม keyword ปัจจุบัน
// แผนจึงไม่เปลี่ยน · เครื่องที่ step ปนกันทั้งวัน/นาที (MIXED) ข้าม ให้คนเลือกเอง
router.post('/machine-master/register-all', verifyToken, writeRoles, async (req, res) => {
  try {
    if (!(await ensureTable(res))) return;
    const summary = await loadSummary(true);
    const toAdd = registerAllRows(summary);
    const mixed = summary.filter((r) => !r.registered && r.keyword_unit === 'MIXED').map((r) => r.machine);
    const by = actor(req);
    await transaction(async (t) => {
      for (const r of toAdd) {
        await t.query(
          `IF NOT EXISTS (SELECT 1 FROM machine_master WHERE machine = @machine)
             INSERT INTO machine_master (machine, unit, updated_by) VALUES (@machine, @unit, @by)`,
          { machine: r.machine, unit: r.unit, by }
        );
      }
    });
    res.json({
      message:
        `ลงทะเบียน ${toAdd.length} เครื่องตามหน่วยปัจจุบัน` +
        (mixed.length ? ` · ข้าม ${mixed.length} เครื่องที่หน่วยปนกัน ต้องเลือกเอง: ${mixed.join(', ')}` : ''),
      added: toAdd.length,
      mixed,
    });
  } catch (err) {
    sendError(req, res, err);
  }
});

module.exports = router;
