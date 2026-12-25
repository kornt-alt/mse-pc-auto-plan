// machineMaster.js — ส่วน pure ของหน้า Machine Master (ทะเบียนเครื่องจักร, 2026-12-22)
// แถวมาจาก GET /machine-master (backend/utils/machineMaster.js summarizeMachines)

export const UNIT_LABEL = { DAY: 'วัน (lead time)', MINUTE: 'นาที/ชิ้น', MIXED: 'ปนกัน' };

// แถวที่ต้องมีคนดู: ยังไม่ลงทะเบียน · หน่วยปนกัน · คิดเป็นนาทีแต่ไม่มีปฏิทิน · ไม่มีใน routing แล้ว
export const needsAttention = (r) =>
  !r.registered || r.unit === 'MIXED' || r.needs_calendar || !r.in_routing;

export function filterMachines(rows, { text = '', onlyAttention = false } = {}) {
  const q = text.trim().toUpperCase();
  return rows.filter(
    (r) =>
      (!q || r.machine.toUpperCase().includes(q) || String(r.machine_group || '').toUpperCase().includes(q)) &&
      (!onlyAttention || needsAttention(r))
  );
}

export function countMachines(rows) {
  return {
    total: rows.length,
    registered: rows.filter((r) => r.registered).length,
    unregistered: rows.filter((r) => !r.registered && r.in_routing).length,
    mixed: rows.filter((r) => r.unit === 'MIXED').length,
    needsCalendar: rows.filter((r) => r.needs_calendar).length,
  };
}

// ข้อความยืนยันตอนเปลี่ยนหน่วย — ⚠️ CT ไม่ถูกแปลงให้ ตัวเลขเดิมเปลี่ยนความหมายทันที
export function unitChangeMessage(row, newUnit) {
  const from = UNIT_LABEL[row.unit] || '-';
  const lines = [
    `${row.machine}: ${from} → ${UNIT_LABEL[newUnit]}`,
    `กระทบ ${row.model_count} รุ่น (${row.routing_rows} แถวใน routing) — มีผลกับแผนรอบถัดไป`,
    newUnit === 'MINUTE'
      ? 'คำเตือน: ค่า CT ไม่ถูกแปลงให้: CT 3 (วัน) จะกลายเป็น 3 นาที/ชิ้น — ตรวจ CT ที่หน้า "ตรวจ CT ข้ามรุ่น" ด้วย'
      : 'คำเตือน: ค่า CT ไม่ถูกแปลงให้: CT 10 (นาที/ชิ้น) จะกลายเป็น 10 วัน — ตรวจ CT ที่หน้า "ตรวจ CT ข้ามรุ่น" ด้วย',
  ];
  if (newUnit === 'MINUTE' && (row.calendar_days_ahead || 0) === 0) {
    lines.push('คำเตือน: เครื่องนี้ยังไม่มีปฏิทิน — งานจะหลุดแผนจนกว่าจะ Generate ปฏิทินให้');
  }
  return lines.join('\n');
}
