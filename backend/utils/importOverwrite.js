// utils/importOverwrite.js — Import จะทับอะไรที่อยู่ใน DB บ้าง (pure ไม่แตะ DB, 2026-12-23)
// Import machines/routing ลบแถวเดิมแล้วใส่ใหม่ ค่าที่แก้ในเว็บจึงหายเงียบ ๆ — preview ใช้ผลนี้เตือนก่อนยืนยัน
//
// เทียบ "ค่าในไฟล์ vs ค่าใน DB ตอนนี้" ไม่ใช่ประวัติการแก้ (activity_log): ตรงกว่า และไม่พลาดค่าที่แก้ทางอื่น
// จับคู่ machine_config ด้วย model|flow|step|เครื่อง ไม่ใช่ alternative_index (สลับลำดับเครื่อง ≠ แก้เวลา)
// คีย์ซ้ำเป็นข้อมูลจริง (ไม่มี unique index) → จับคู่ตามลำดับที่เจอ
'use strict';

const SAMPLE_MAX = 10;

const norm = (v) => String(v ?? '').trim();
const keyOf = (row, fields) => fields.map((f) => norm(row[f]).toUpperCase()).join('|');
const jigSet = (list) =>
  [...new Set((list || []).map(norm).filter((j) => j && j !== '-'))].sort().join(', ');

const SAME = {
  number: (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 1e-9,
  text: (a, b) => norm(a) === norm(b),
  jigs: (a, b) => jigSet(a) === jigSet(b),
};
const SHOW = {
  number: (v) => Number(v) || 0,
  text: norm,
  jigs: jigSet,
};

const capped = (names) => ({ count: names.length, names: names.slice(0, SAMPLE_MAX) });

// existing/incoming: แถวเป็น object ชื่อคอลัมน์ DB · keyFields: คอลัมน์ที่ใช้จับคู่
// compareFields: [{ field, type: 'number'|'text'|'jigs' }] · describe(row): ชื่อแถวที่คนอ่านออก
// replaceAll: ล้างทั้งตาราง → รุ่นที่ไม่อยู่ในไฟล์หายด้วย
function summarizeOverwrite({ existing, incoming, keyFields, compareFields, describe, replaceAll = false }) {
  const byKey = new Map();
  const fileModels = new Set();
  for (const r of incoming) {
    const k = keyOf(r, keyFields);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
    fileModels.add(norm(r.model).toUpperCase());
  }

  const changed = [];
  const byField = {};
  const removed = [];
  const reenabled = [];
  const lostModels = new Set();
  for (const old of existing) {
    if (!fileModels.has(norm(old.model).toUpperCase())) {
      if (replaceAll) lostModels.add(norm(old.model));
      continue;
    }
    const next = (byKey.get(keyOf(old, keyFields)) || []).shift();
    if (!next) {
      removed.push(describe(old));
      continue;
    }
    // ไฟล์ไม่มีคอลัมน์ is_active → แถวใหม่ได้ DEFAULT 1 เครื่องที่ปิดไว้จึงกลับมาเปิด
    if (old.is_active === false || old.is_active === 0) reenabled.push(describe(old));
    const changes = compareFields
      .filter(({ field, type }) => !SAME[type](old[field], next[field]))
      .map(({ field, type }) => ({ field, from: SHOW[type](old[field]), to: SHOW[type](next[field]) }));
    if (changes.length === 0) continue;
    for (const c of changes) byField[c.field] = (byField[c.field] || 0) + 1;
    changed.push({ model: norm(old.model), name: describe(old), changes });
  }

  return {
    rows_changed: changed.length,
    models_changed: new Set(changed.map((c) => c.model)).size,
    by_field: byField,
    samples: changed.slice(0, SAMPLE_MAX).map(({ name, changes }) => ({ name, changes })),
    removed: capped(removed),
    reenabled: capped(reenabled),
    models_lost: capped([...lostModels].sort()),
  };
}

module.exports = { summarizeOverwrite };
