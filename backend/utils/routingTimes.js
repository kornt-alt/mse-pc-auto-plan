// utils/routingTimes.js — ตรวจ body ของ PUT /api/routing_review/times (pure ไม่แตะ DB)
// หน้า "ตรวจ CT ข้ามรุ่น" (frontend pages/ctReview) แก้เวลาได้ทีละหลายร้อยแถว **ข้ามหลาย model**
//
//   rows = [{ id, cycle_time?, setup_time?, handling_time? }]   → UPDATE machine_config
//
// ⚠️ แก้ได้ **เฉพาะช่องเวลา** โดยตั้งใจ — เครื่อง / จิ๊ก / is_active / ลำดับ step มีกติกากันพัง
// อยู่ใน PUT /routing_machine_config/bulk_edit แล้ว (last-active-machine guard, jig sentinel,
// MINOR_SETUP) การเปิดทางที่สองให้แก้สิ่งเหล่านั้นข้ามรุ่นคือการทำกติกาซ้ำสองที่ที่จะ drift จากกัน
//
// ช่องที่ไม่ได้ส่งมา = ไม่แตะ (ไม่ใช่ทับด้วย 0) — กติกาเดียวกับ handling_time ใน bulk_edit
'use strict';

// หนึ่งครั้งกดบันทึก เช่น "ตั้ง CT ให้ CM1 ทุกแถวที่กรองอยู่" ได้หลักร้อย — 3000 เผื่อไว้มาก
// UPDATE ยิงทีละแถว (แถวละ ≤4 parameter) จึงไม่ชนเพดาน ~2100 parameter ของ SQL Server
const MAX_ROWS = 3000;

const TIME_FIELDS = ['cycle_time', 'setup_time', 'handling_time'];

const toId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// undefined = ไม่ได้ส่ง (ไม่แตะ) · ตัวเลข ≥ 0 = ค่าใหม่ · อย่างอื่น = ผิด
const readTime = (v) => {
  if (v === undefined) return { skip: true };
  if (v === null || v === '') return { bad: true };
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? { value: n } : { bad: true };
};

const LABEL = { cycle_time: 'เวลาต่อชิ้น (CT)', setup_time: 'เวลาตั้งเครื่อง', handling_time: 'เวลาหยิบจับ' };

// parseTimeEdits(body) → { rows: [{id, cycle_time?, setup_time?, handling_time?}], error }
function parseTimeEdits(body) {
  const raw = body && typeof body === 'object' ? body : {};
  const list = Array.isArray(raw.rows) ? raw.rows : null;
  if (!list) return { rows: [], error: 'ไม่มีรายการที่จะบันทึก' };
  if (list.length === 0) return { rows: [], error: 'ไม่มีรายการที่จะบันทึก' };
  if (list.length > MAX_ROWS) {
    return { rows: [], error: `บันทึกได้ครั้งละไม่เกิน ${MAX_ROWS} แถว (ส่งมา ${list.length}) — กรองให้แคบลงแล้วบันทึกเป็นรอบ ๆ` };
  }

  const rows = [];
  const seen = new Set();
  for (const item of list) {
    const id = toId(item?.id);
    if (!id) return { rows: [], error: 'มีแถวที่ไม่มีรหัส (id) ถูกต้อง — กดรีเฟรชแล้วลองใหม่' };
    if (seen.has(id)) return { rows: [], error: `แถว id ${id} ถูกส่งมาซ้ำ` };
    seen.add(id);

    const row = { id };
    for (const f of TIME_FIELDS) {
      const r = readTime(item[f]);
      if (r.bad) return { rows: [], error: `${LABEL[f]} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป (แถว id ${id})` };
      if (!r.skip) row[f] = r.value;
    }
    if (Object.keys(row).length === 1) {
      return { rows: [], error: `แถว id ${id} ไม่มีช่องเวลาที่จะแก้` };
    }
    rows.push(row);
  }
  return { rows, error: null };
}

module.exports = { MAX_ROWS, TIME_FIELDS, parseTimeEdits };
