// services/autoReplanJob.js — Replan อัตโนมัติต้นกะ (2026-12-22, Korn เลือกแบบ "ต้นกะ")
// ทุก 30 วิ ดูว่าถึงเวลาต้นกะ (AUTO_REPLAN_TIMES, เวลาไทยผ่าน nowBangkokString) หรือยัง
// ถึงแล้ว + มียอดผลิตใหม่หลังแผนล่าสุด + ไม่มีใครรันแผนอยู่ → Replan (FIXED คงที่ เหมือนกดปุ่ม)
// บันทึกใน plan_runs เป็น kind 'AUTO' (ย้อนกลับได้จากหน้าประวัติแผน) · ระหว่างกะไม่ขยับ
//
// ⚠️ อยู่ใน process เดียวกับ API — process เดียวเท่านั้น (planLock เป็น in-memory)
// ⚠️ ไม่มีแผนเลย (last_plan = '-') = ไม่รัน — แผนแรกต้องให้คนกด Run เอง
// ⚠️ ไม่ throw — ทุกกรณีจบด้วย log; แต่ละ slot ลองครั้งเดียว (lock ไม่ว่าง = ข้ามรอบนั้นไปเลย ไม่วนลองซ้ำ)
'use strict';
const { parseTimes, dueSlot } = require('../utils/autoReplan');

const TICK_MS = 30 * 1000;

// deps ฉีดได้เพื่อเทส — ค่า default require แบบ lazy (เทส pure ไม่ต้องมี .env/DB)
function defaultDeps() {
  const { query } = require('../db/pool');
  const { nowBangkokString } = require('../utils/dates');
  const timestamps = require('../state/timestamps');
  const planLock = require('../state/planLock');
  const { runRealReplan } = require('./replanService');
  return {
    now: () => nowBangkokString(),
    lastPlan: () => timestamps.get().last_plan,
    // production_records.timestamp เก็บเวลาไทย (DATETIME) — เทียบใน SQL แบบเดียวกับ Daily Result
    countNewRecords: async (since) =>
      (await query(
        'SELECT COUNT(*) AS n FROM production_records WHERE timestamp > CONVERT(DATETIME, @s, 120)',
        { s: since }
      ))[0].n,
    lock: planLock,
    runReplan: () => runRealReplan({ actor: 'AUTO', kind: 'AUTO' }),
    log: (msg) => console.log(`[auto-replan] ${msg}`),
  };
}

function createAutoReplanJob({ times, deps = defaultDeps() }) {
  let lastSlot = null;

  // คืนสถานะของรอบนี้ (ใช้ในเทส/log): 'idle' | 'no-plan' | 'no-new-output' | 'busy' | 'ran' | 'error'
  async function tick() {
    const slot = dueSlot(deps.now(), times);
    if (!slot || slot === lastSlot) return 'idle';
    lastSlot = slot; // ลอง slot นี้ครั้งเดียว ไม่ว่าผลจะเป็นอะไร
    try {
      const since = deps.lastPlan();
      if (!since || since === '-') {
        deps.log(`${slot} ข้าม — ยังไม่เคยมีแผน`);
        return 'no-plan';
      }
      const n = Number(await deps.countNewRecords(since)) || 0;
      if (n === 0) {
        deps.log(`${slot} ข้าม — ไม่มียอดผลิตใหม่ตั้งแต่แผนล่าสุด (${since})`);
        return 'no-new-output';
      }
      if (!deps.lock.tryAcquire()) {
        deps.log(`${slot} ข้าม — มีการวางแผนกำลังทำงานอยู่`);
        return 'busy';
      }
      try {
        const result = await deps.runReplan();
        deps.log(`${slot} Replan แล้ว (ยอดใหม่ ${n} รายการ) — ${result?.message ?? ''}`);
        return 'ran';
      } finally {
        deps.lock.release();
      }
    } catch (err) {
      deps.log(`${slot} ล้มเหลว: ${err.message}`);
      return 'error';
    }
  }

  let timer = null;
  return {
    tick,
    start() {
      if (timer || times.length === 0) return;
      timer = setInterval(() => { tick(); }, TICK_MS);
      if (timer.unref) timer.unref();
      deps.log(`เปิดใช้งาน — รอบต้นกะ ${times.join(', ')}`);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

module.exports = { createAutoReplanJob, parseTimes };
