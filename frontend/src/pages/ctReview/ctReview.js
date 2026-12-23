// ctReview.js — ตรรกะ pure ของหน้า "ตรวจ CT ข้ามรุ่น" (CtReviewPage.js วาดอย่างเดียว)
// ข้อมูลมาจาก GET /routing_review (ทุกแถว machine_config ทุก model) บันทึกผ่าน PUT /routing_review/times
//
// แก้ได้เฉพาะเวลา 3 ช่อง — เครื่อง/จิ๊ก/เปิดปิด/ลำดับ ยังแก้ที่หน้า Routing Config (เหตุผลที่หัว
// backend/utils/routingTimes.js) edits เก็บเป็น { [id]: { field: 'ค่าที่พิมพ์' } } เหมือนตาราง "แก้ค่า"

export const TIME_FIELDS = ['cycle_time', 'handling_time', 'setup_time'];

// ค่า CT ที่สคริปต์ล้าง routing ใส่ให้เมื่อหา CT จริงไม่เจอ (tools/routing_import/clean_job_ticket.py)
export const DEFAULT_CT = 10;

const up = (v) => String(v ?? '').trim().toUpperCase();

export const uniqueSorted = (rows, field) =>
  [...new Set(rows.map((r) => r[field]).filter((v) => v != null && v !== ''))].sort();

// filters = { machines: [], step: '', model: '', onlyDefaultCt, onlyMinuteUnit, hideInactive }
export function filterRows(rows, f = {}) {
  const machines = new Set((f.machines || []).map(up));
  const step = up(f.step);
  const model = up(f.model);
  return rows.filter((r) => {
    if (machines.size > 0 && !machines.has(up(r.machine))) return false;
    if (step && !up(r.step_name).includes(step)) return false;
    if (model && !up(r.model).includes(model)) return false;
    if (f.onlyDefaultCt && Number(r.cycle_time) !== DEFAULT_CT) return false;
    if (f.onlyMinuteUnit && r.is_day_unit) return false;
    if (f.hideInactive && r.is_active === false) return false;
    return true;
  });
}

export const valueOf = (edits, row, field) =>
  edits[row.id] && edits[row.id][field] !== undefined ? edits[row.id][field] : row[field];

// ตั้งค่าช่องเดียว — พิมพ์กลับเป็นค่าเดิมเป๊ะ = ไม่ถือว่าแก้ (ช่องหายเหลือง)
export function setEdit(edits, row, field, raw) {
  const next = { ...edits };
  const cur = { ...(next[row.id] || {}) };
  if (String(raw).trim() !== '' && Number(raw) === Number(row[field])) delete cur[field];
  else cur[field] = raw;
  if (Object.keys(cur).length === 0) delete next[row.id];
  else next[row.id] = cur;
  return next;
}

// ใช้ค่าเดียวกับหลายแถว — values = { cycle_time: '4.5', setup_time: '' } ช่องว่าง = ไม่แตะ
export function applyBulk(edits, rows, values) {
  let next = edits;
  for (const field of TIME_FIELDS) {
    const v = values[field];
    if (v === undefined || String(v).trim() === '') continue;
    for (const r of rows) next = setEdit(next, r, field, v);
  }
  return next;
}

const validTime = (v) => String(v).trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;

// problems = { [id]: { field: 'ข้อความ' } } — มีอันเดียวก็ห้ามบันทึก
export function findProblems(edits) {
  const out = {};
  for (const [id, fields] of Object.entries(edits)) {
    for (const [field, v] of Object.entries(fields)) {
      if (!validTime(v)) {
        out[id] = { ...(out[id] || {}), [field]: 'ต้องเป็นตัวเลข ≥ 0' };
      }
    }
  }
  return out;
}

// body ของ PUT /routing_review/times
export function buildPayload(edits) {
  return {
    rows: Object.entries(edits).map(([id, fields]) => {
      const row = { id: Number(id) };
      for (const [f, v] of Object.entries(fields)) row[f] = Number(v);
      return row;
    }),
  };
}

export function editSummary(edits, rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ids = Object.keys(edits).map(Number);
  const models = new Set(ids.map((id) => byId.get(id)?.model).filter(Boolean));
  return { rowCount: ids.length, modelCount: models.size };
}
