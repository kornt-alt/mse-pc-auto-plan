// OverwriteWarning.js — ค่าใน DB ที่ไฟล์ import จะทับ (backend/utils/importOverwrite.js, 2026-12-23)
// ไฟล์ตรงกับในระบบทุกช่อง = ไม่แสดงอะไร · backend ตัดรายชื่อมาให้ไม่เกิน 10 → บอกด้วยว่าเหลืออีกเท่าไหร่
import React from 'react';

const FIELD_LABEL = {
  cycle_time: 'CT',
  handling_time: 'หยิบจับ',
  setup_time: 'Setup',
  jigs: 'จิ๊ก',
  comments: 'หมายเหตุงาน',
  step_name: 'ชื่อขั้นตอน',
  setup_group: 'Setup Group',
};
const labelOf = (f) => FIELD_LABEL[f] || f;
const show = (v) => (v === '' ? 'ว่าง' : v);
const num = (n) => Number(n).toLocaleString();

const Section = ({ title, items, total, unit }) => (
  <>
    <div className="fw-semibold">{title}</div>
    <ul className="mb-1 ps-3">
      {items.map((t, i) => <li key={`${t}-${i}`}>{t}</li>)}
      {total > items.length && <li>…และอีก {num(total - items.length)} {unit}</li>}
    </ul>
  </>
);

const OverwriteWarning = ({ overwrite: o }) => {
  if (!o) return null;
  const { removed, reenabled, models_lost: lost } = o;
  if (!o.rows_changed && !removed.count && !reenabled.count && !lost.count) return null;
  const fields = Object.entries(o.by_field).map(([f, n]) => `${labelOf(f)} ${num(n)}`).join(' · ');
  return (
    <div className="alert alert-danger py-2 mb-3 small" role="alert">
      <div className="fw-bold mb-1">
        <i className="bi bi-exclamation-octagon-fill me-2" aria-hidden="true" />
        ไฟล์นี้จะทับข้อมูลที่ใช้อยู่ตอนนี้ (รวมค่าที่แก้ในเว็บ) และย้อนกลับไม่ได้
      </div>
      <div className="mc-freeze" style={{ maxHeight: 300 }}>
        {lost.count > 0 && (
          <Section title={`รุ่นที่ไม่มีในไฟล์จะหายไป ${num(lost.count)} รุ่น`} items={lost.names} total={lost.count} unit="รุ่น" />
        )}
        {reenabled.count > 0 && (
          <Section title={`เครื่องที่ปิดใช้งานไว้จะกลับมาเปิด ${num(reenabled.count)} แถว`} items={reenabled.names} total={reenabled.count} unit="แถว" />
        )}
        {o.rows_changed > 0 && (
          <Section
            title={`ค่าเปลี่ยน ${num(o.rows_changed)} แถว ใน ${num(o.models_changed)} รุ่น (${fields})`}
            items={o.samples.map((s) =>
              `${s.name}: ${s.changes.map((c) => `${labelOf(c.field)} ${show(c.from)} → ${show(c.to)}`).join(', ')}`)}
            total={o.rows_changed}
            unit="แถว"
          />
        )}
        {removed.count > 0 && (
          <Section title={`แถวที่ไม่มีในไฟล์จะถูกลบ ${num(removed.count)} แถว`} items={removed.names} total={removed.count} unit="แถว" />
        )}
      </div>
    </div>
  );
};

export default OverwriteWarning;
