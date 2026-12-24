// ดึง Order จาก SAP ทีละ C/O สำหรับการ์ด Production Result + สร้างส่วน SAP ของรายงาน .md
// pure ยกเว้น fetchOne ที่ผู้เรียกส่งเข้ามา — กติกาแปลงข้อมูลทั้งหมดอยู่ backend/utils/productionImport.js

// field ที่ backend ใช้ (mapSapOrder) — ตัดที่เหลือทิ้งก่อนส่ง ไม่งั้นหลายร้อยใบจะใหญ่เกินจำเป็น
export const SAP_FIELDS = [
  'OrderNumber', 'MaterialDescription', 'TotalOrderQuantity', 'BasicFinishDate', 'GRQtyForOrderItem',
  'ComponentMaterial', 'ComponentMaterialDescription',
];
const STOP_AFTER = 5; // error ติดกันเท่านี้ = เครือข่าย/token มีปัญหา หยุดเลย ไม่ยิงต่ออีกหลายร้อยครั้ง

export const trimSapRow = (row) =>
  Object.fromEntries(SAP_FIELDS.filter((f) => row?.[f] !== undefined).map((f) => [f, row[f]]));

export const countSap = (results) => {
  const by = (s) => Object.keys(results).filter((c) => results[c].status === s);
  return { ok: by('ok'), empty: by('empty'), error: by('error') };
};

// previous: ผลรอบก่อน — ใบที่ไม่ error ไม่ยิงซ้ำ
// คืน { results: { [C/O]: {status:'ok'|'empty'|'error', rows, error} }, fields, sample, stopped }
export async function fetchSapForBatches(batches, fetchOne, { previous = null, concurrency = 4, onProgress } = {}) {
  const results = {};
  for (const c of batches) {
    const p = previous?.results?.[c];
    if (p && p.status !== 'error') results[c] = p;
  }
  const todo = batches.filter((c) => !results[c]);
  let fields = previous?.fields ?? null; // ชื่อ field จริงจาก SAP — ลงรายงานไว้ตรวจ
  let next = 0;
  let streak = 0;
  let stopped = false;

  const worker = async () => {
    while (next < todo.length && !stopped) {
      const co = todo[next];
      next += 1;
      try {
        const rows = await fetchOne(co);
        if (rows.length && !fields) fields = Object.keys(rows[0]);
        results[co] = { status: rows.length ? 'ok' : 'empty', rows: rows.map(trimSapRow) };
        streak = 0;
      } catch (err) {
        results[co] = { status: 'error', rows: [], error: err.message };
        streak += 1;
        if (streak >= STOP_AFTER) stopped = true;
      }
      onProgress?.(Object.keys(results).length, batches.length);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { results, fields, stopped };
}

export function buildSapReport({ batches, other = [], sap }) {
  const lines = ['## ดึงจาก SAP'];
  if (!sap) return [...lines, '- ยังไม่ได้ดึง'].join('\n');
  const { ok, empty, error } = countSap(sap.results);
  const left = batches.filter((c) => !sap.results[c]);
  lines.push(`- C/O เลข SAP ${batches.length} ใบ · ไม่ใช่เลข SAP ${other.length} ใบ${other.length ? ` (${other.join(', ')})` : ''}`);
  lines.push(`- เจอ ${ok.length} · ไม่พบ ${empty.length} · error ${error.length} · ยังไม่ได้ยิง ${left.length}${sap.stopped ? ` (หยุดเพราะ error ติดกัน ${STOP_AFTER} ครั้ง)` : ''}`);
  if (empty.length) lines.push(`- ไม่พบใน SAP: ${empty.join(', ')}`);
  const kinds = new Map();
  for (const c of error) kinds.set(sap.results[c].error, [...(kinds.get(sap.results[c].error) || []), c]);
  for (const [msg, cos] of kinds) lines.push(`- error \`${msg}\` × ${cos.length}: ${cos.slice(0, 10).join(', ')}`);
  if (sap.fields) {
    const lacking = SAP_FIELDS.filter((f) => !sap.fields.includes(f));
    lines.push(`- field ที่ SAP ส่งมา: ${sap.fields.join(', ')}`);
    lines.push(`- field ที่ใช้แต่ SAP ไม่ส่ง: ${lacking.length ? `**${lacking.join(', ')}**` : 'ไม่มี (ครบ)'}`);
  }
  if (ok.length) lines.push(`- ตัวอย่าง ${ok[0]}: \`${JSON.stringify(sap.results[ok[0]].rows[0])}\``);
  return lines.join('\n');
}

// รายงานเต็มที่ดาวน์โหลด — สร้างได้แม้พังกลางทาง (result = null, error = ข้อความ)
export function buildReport({ fileName, time, batches, other, sap, result, error }) {
  let head = '> ❌ **ไม่สำเร็จ ไม่มีอะไรถูกบันทึก**';
  if (result?.committed) head = '> ✅ **บันทึกลงระบบแล้ว**';
  else if (result?.ok) head = '> 🟡 **ตรวจสอบแล้ว ยังไม่บันทึก**';
  return [
    '# รายงานนำเข้า Production Result', '', head, '', `- เวลา: ${time} · ไฟล์: ${fileName}`, '',
    buildSapReport({ batches, other, sap }),
    ...(error ? ['', '## Error', '```', error, '```'] : []),
    result?.report ?? '',
  ].join('\n');
}
