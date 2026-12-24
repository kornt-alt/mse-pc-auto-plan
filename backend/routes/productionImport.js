// routes/productionImport.js — การ์ด "Production Result" ในหน้า Import (mount ที่ /api)
//   POST /production-import/batches  ไฟล์ Excel → C/O ที่ browser ต้องไปดึงจาก SAP
//   POST /production-import          ไฟล์ + ผลจาก SAP → preview (dry_run=1) หรือบันทึกจริง
// SAP ถูกเรียกจาก browser เท่านั้น (server อยู่ DMZ) — ดู frontend/src/utils/hanaApi.js
const express = require('express');
const multer = require('multer');
const { transaction } = require('../db/pool');
const { verifyToken, requireRole } = require('../middleware/auth');
const { sendError } = require('../middleware/errorHandler');
const { MAX_FILE_SIZE } = require('../utils/attachments');
const planLock = require('../state/planLock');
const timestamps = require('../state/timestamps');
const service = require('../services/productionImportService');

const router = express.Router();
const writeRoles = requireRole('ADMIN', 'PLANNER');
// ผล SAP มาเป็น field ข้อความ — ค่าเริ่มต้นของ multer (1 MB) ไม่พอสำหรับหลายร้อยใบ
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE, fieldSize: 20 * 1024 * 1024 } });

const uploadSingle = (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    const big = err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FIELD_VALUE';
    return res.status(400).json({ message: big ? 'ไฟล์หรือข้อมูลจาก SAP ใหญ่เกินไป' : 'อัปโหลดไฟล์ไม่สำเร็จ' });
  });
};

// อ่านไฟล์ — ผิดรูปแบบตอบ 400 เอง แล้วคืน null
const rowsOf = (req, res) => {
  if (!req.file) {
    res.status(400).json({ message: 'ไม่พบไฟล์ที่อัปโหลด (form field "file")' });
    return null;
  }
  try {
    const rows = service.readRows(req.file.buffer);
    if (rows.length > 0) return rows;
    res.status(400).json({ message: 'ไฟล์ไม่มีข้อมูล' });
  } catch (err) {
    const known = /^ชีทขาดคอลัมน์/.test(err.message);
    res.status(400).json({ message: known ? `${err.message} — ต้องเป็นไฟล์ MSE DAILY PRO DASHBOARD` : 'อ่านไฟล์ Excel ไม่ได้' });
  }
  return null;
};

router.post('/production-import/batches', verifyToken, writeRoles, uploadSingle, (req, res) => {
  const rows = rowsOf(req, res);
  if (rows) res.json({ rows: rows.length, ...service.splitBatches(rows) });
});

router.post('/production-import', verifyToken, writeRoles, uploadSingle, async (req, res) => {
  const rawSap = req.body?.sap;
  if (req.body) delete req.body.sap; // ก้อนใหญ่ — ไม่ให้ไหลลง activity_log
  const rows = rowsOf(req, res);
  if (!rows) return;
  let sapResults;
  try { sapResults = JSON.parse(rawSap); } catch { sapResults = null; }
  if (!sapResults || typeof sapResults !== 'object' || Array.isArray(sapResults)) {
    res.status(400).json({ message: 'ไม่มีข้อมูลจาก SAP — กดดึงข้อมูลใหม่' });
    return;
  }
  // preview ก็เขียนใน transaction แล้ว rollback → ถือ lock เดียวกับการวางแผนทั้งสองแบบ
  if (!planLock.tryAcquire()) {
    res.status(409).json({ message: 'มีการวางแผนหรือนำเข้าข้อมูลกำลังทำงานอยู่ กรุณารอสักครู่' });
    return;
  }
  try {
    const apply = !['1', 'true'].includes(String(req.body?.dry_run ?? '').toLowerCase());
    const { md, ...result } = await service.runImport({ transaction, rows, sapResults, apply });
    if (result.committed) timestamps.markEdit();
    res.locals.auditDetail = { committed: result.committed, ...result.summary };
    res.json({ ...result, report: md.join('\n') });
  } catch (err) {
    sendError(req, res, err);
  } finally {
    planLock.release();
  }
});

module.exports = router;
