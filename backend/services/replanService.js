// services/replanService.js — Replan จริง (บันทึกลง DB) ที่ใช้ร่วมกันระหว่างปุ่ม Replan (routes/schedule.js)
// กับ Replan อัตโนมัติต้นกะ (services/autoReplanJob.js) — สองทางต้องทำงานเหมือนกันทุกขั้น
// ⚠️ ไม่จับ planLock เอง — ผู้เรียกถือ lock (route ตอบ 409 / job ข้ามรอบ)
'use strict';
const { transaction } = require('../db/pool');
const schedulerService = require('./schedulerService');
const timestamps = require('../state/timestamps');

// api.py L393-426: ล้างป้าย ❓ ทุก order (ไม่ลบ) -> ประทับใหม่ (PACK แตก original_batches) -> ปลดป้าย New
// ย้ายมาจาก POST /schedule/replan ตัวอักษรเดิม
async function finalizeReplan(totalPlanMap) {
  await transaction(async (t) => {
    await t.query('UPDATE orders SET is_missing_routing = 0 WHERE is_deleted = 0');
    for (const [packedBatchId, planInfo] of Object.entries(totalPlanMap)) {
      if (planInfo.is_missing_routing !== true) continue;
      const originalBatches = planInfo.original_batches || [];
      if (originalBatches.length === 0) {
        await t.query('UPDATE orders SET is_missing_routing = 1 WHERE batch = @batch', {
          batch: packedBatchId,
        });
      } else {
        for (const orig of originalBatches) {
          const realBatchId = orig && orig.batch;
          if (realBatchId) {
            await t.query('UPDATE orders SET is_missing_routing = 1 WHERE batch = @batch', {
              batch: realBatchId,
            });
          }
        }
      }
    }
    await t.query('UPDATE orders SET is_new = 0 WHERE is_new = 1');
  });
}

// Replan จริงแบบไม่มี override (ค่าที่เก็บใน orders เท่านั้น) — kind ลง plan_runs ('REPLAN' | 'AUTO')
async function runRealReplan({ actor = null, kind = 'REPLAN' } = {}) {
  timestamps.markEdit(); // = api.py L379 (GLOBAL_LAST_EDIT_TIME ก่อนรัน)
  const result = await schedulerService.run(true, { actor, kind });
  await finalizeReplan(result.total_plan_map || {});
  return result;
}

module.exports = { finalizeReplan, runRealReplan };
