// utils/autoReplan.js — ส่วน pure ของ Replan อัตโนมัติต้นกะ (ไม่แตะ DB/นาฬิกา — ผู้เรียกส่งเวลามาเอง)
'use strict';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

// "07:00, 19:00,bad" → ['07:00','19:00'] (เรียง ไม่ซ้ำ รูปแบบผิดตัดทิ้ง; "7:00" เติม 0 ให้)
function parseTimes(raw) {
  const out = new Set();
  for (const part of String(raw ?? '').split(',')) {
    let t = part.trim();
    if (/^\d:\d\d$/.test(t)) t = `0${t}`;
    if (TIME_RE.test(t)) out.add(t);
  }
  return [...out].sort();
}

const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

// nowStr = 'YYYY-MM-DD HH:mm[:ss]' (เวลาไทยจาก nowBangkokString) → slot 'YYYY-MM-DD HH:mm' ที่ถึงเวลารัน
// = now อยู่ในช่วง [slot, slot + windowMin) — ช่วงเผื่อไว้ให้ timer ที่ตื่นช้า/เครื่องหน่วง ไม่พลาดรอบ
// ไม่อยู่ในช่วงไหนเลย = null · ช่วงไม่ข้ามเที่ยงคืน (slot 23:55 + 15 นาที ตัดที่ 23:59)
function dueSlot(nowStr, times, windowMin = 15) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/.exec(String(nowStr ?? ''));
  if (!m) return null;
  const nowMin = Number(m[2]) * 60 + Number(m[3]);
  let hit = null;
  for (const t of times) {
    const start = toMin(t);
    if (nowMin >= start && nowMin < start + windowMin) hit = t;
  }
  return hit ? `${m[1]} ${hit}` : null;
}

module.exports = { parseTimes, dueSlot };
