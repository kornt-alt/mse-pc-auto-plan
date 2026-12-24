// การ์ด Production Result — ยอดผลิตจริงจาก MSE DAILY PRO DASHBOARD.xlsx + Order จาก SAP ในขั้นตอนเดียว
//   เลือกไฟล์ → backend บอก C/O → browser ดึง SAP ทีละใบ → backend ตรวจ (ทำจริงแล้ว rollback) → ยืนยัน → บันทึก
//   ⚠️ SAP ต้องยิงจาก browser (server อยู่ DMZ ไปไม่ถึง) — เหตุผลเดียวกับ HanaOrderCard
//   ผล SAP เก็บไว้ในการ์ด: ตอนบันทึกจริงใช้ชุดเดียวกับที่ตรวจ และกดลองใหม่ยิงเฉพาะใบที่ error
import React, { useState } from 'react';
import { Card, Button, Form, Spinner, Table, ProgressBar } from 'react-bootstrap';
import { saveAs } from 'file-saver';
import { apiCall } from '../../api/client';
import ConfirmModal from '../../components/shared/ConfirmModal';
import { fetchHanaOrders, hanaConfigStatus, HANA_DEFAULT_PLANT } from '../../utils/hanaApi';
import { exportWorkbook } from '../../utils/xlsxExport';
import { fetchSapForBatches, buildReport, countSap } from '../../utils/productionImport';

const nowText = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' });
const n = (v) => Number(v ?? 0).toLocaleString();

const summaryLines = (s) => [
  ['ยอดผลิตที่นำเข้า', `${n(s.imported_rows)} จาก ${n(s.file_rows)} แถว (${n(s.imported_pieces)} ชิ้น)`],
  ['แทนที่ยอดที่นำเข้ารอบก่อน', `${n(s.replaced_rows)} แถว`, s.replaced_rows > 0],
  ['Order สร้างใหม่ / มีอยู่แล้ว', `${n(s.orders_new)} / ${n(s.orders_existing)} ใบ`],
  ['ปิดเพราะ SAP รับเข้าครบ', `${n(s.closed)} ใบ`],
  ['ตั้งจุดเริ่ม WIP', `${n(s.wip_set)} ใบ`],
  ['หลาย routing เข้ากันเท่ากัน — ต้องตรวจ', `${n(s.tied)} ใบ`, s.tied > 0, 'text-warning-emphasis'],
  ['หา step ไม่ได้ — ไม่นำเข้า', `${n(s.unresolved_rows)} แถว (${n(s.unresolved_pieces)} ชิ้น)`, s.unresolved_rows > 0, 'text-danger'],
  ['C/O ที่ข้าม', `${n(s.skipped_orders)} ใบ`, s.skipped_orders > 0, 'text-danger'],
  ['ไม่ใช่เลข SAP / ไม่มี C/O — ไม่นำเข้า', `${n(s.outside_rows)} แถว`, s.outside_rows > 0, 'text-danger'],
].filter(([, , show = true]) => show);

const ProductionResultCard = ({ busy }) => {
  const [file, setFile] = useState(null);
  const [step, setStep] = useState(null); // ข้อความขั้นที่กำลังทำ — null = ว่าง
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [ctx, setCtx] = useState(null); // { batches, other, sap }
  const [result, setResult] = useState(null);
  const [confirm, setConfirm] = useState(null);

  const cfg = hanaConfigStatus();
  const working = !!step;
  const disabled = busy || working || !!confirm;
  const sapCount = ctx?.sap ? countSap(ctx.sap.results) : null;
  const sapIncomplete = !!ctx?.sap && sapCount.ok.length + sapCount.empty.length < ctx.batches.length;

  const pick = (f) => { setFile(f); setCtx(null); setResult(null); setError(''); };

  const post = (sap, dryRun) => {
    const fd = new FormData();
    // field ข้อความต้องมาก่อนไฟล์ — multer อ่านตามลำดับ
    if (dryRun) fd.append('dry_run', '1');
    fd.append('sap', JSON.stringify(sap.results));
    fd.append('file', file);
    return apiCall('/production-import', { method: 'POST', body: fd });
  };

  const check = async () => {
    setError('');
    setResult(null);
    setStep('กำลังอ่านไฟล์...');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const { batches, other } = await apiCall('/production-import/batches', { method: 'POST', body: fd });
      setStep('กำลังดึง Order จาก SAP...');
      setProgress({ done: 0, total: batches.length });
      const sap = await fetchSapForBatches(
        batches,
        (co) => fetchHanaOrders({ plant: HANA_DEFAULT_PLANT || 'LB69', orderNoFrom: co, orderNoTo: co }),
        { previous: sapIncomplete ? ctx.sap : null, onProgress: (done, total) => setProgress({ done, total }) },
      );
      setCtx({ batches, other, sap });
      setProgress(null);
      const c = countSap(sap.results);
      if (batches.length > 0 && c.ok.length + c.empty.length === 0) {
        throw new Error(`ดึง SAP ไม่สำเร็จ: ${sap.results[c.error[0]]?.error ?? 'ไม่ทราบสาเหตุ'}`);
      }
      setStep('กำลังตรวจสอบกับ routing และข้อมูลในระบบ...');
      const r = await post(sap, true);
      setResult(r);
      if (!r.ok) setError('ยอดที่อ่านกลับไม่ตรงกับไฟล์ — บันทึกไม่ได้ ดาวน์โหลดรายงานเพื่อดูรายละเอียด');
    } catch (err) {
      setError(err.message);
    } finally {
      setStep(null);
      setProgress(null);
    }
  };

  const save = async () => {
    setError('');
    setStep('กำลังบันทึก...');
    try {
      const r = await post(ctx.sap, false);
      setResult(r);
      if (!r.committed) setError('ยอดที่อ่านกลับไม่ตรงกับไฟล์ — ยกเลิกทั้งหมด ไม่มีอะไรถูกบันทึก');
    } catch (err) {
      // ไม่รู้แน่ว่าเซิร์ฟเวอร์บันทึกไปแล้วหรือยัง (เช่นเน็ตหลุดตอนรอคำตอบ) → ให้ตรวจใหม่ก่อนบันทึกซ้ำ
      setResult(null);
      setError(`${err.message} — กดตรวจสอบอีกครั้งเพื่อดูสถานะล่าสุด (นำเข้าซ้ำยอดไม่เบิ้ล)`);
    } finally {
      setStep(null);
    }
  };

  const askSave = () => {
    const s = result.summary;
    setConfirm({
      title: 'บันทึก Production Result เข้าระบบ',
      body: (
        <div className="small">
          <div>นำเข้ายอด {n(s.imported_rows)} แถว · สร้าง Order {n(s.orders_new)} ใบ · ปิด Order {n(s.closed)} ใบ</div>
          {sapIncomplete && (
            <div className="text-danger mt-2">
              ยังดึง SAP ไม่ครบ {n(ctx.batches.length - sapCount.ok.length - sapCount.empty.length)} ใบ — ใบที่ยังไม่มีในระบบจะไม่ถูกนำเข้า
            </div>
          )}
          <div className="text-muted mt-2">ใบที่หน้างานยิงยอดในระบบแล้ว และ WIP ที่ PC ตั้งเอง จะไม่ถูกทับ</div>
        </div>
      ),
      confirmLabel: 'ยืนยันบันทึก',
      variant: s.closed > 0 || sapIncomplete ? 'warning' : 'primary',
      onConfirm: save,
    });
  };

  const downloadReport = () => {
    const text = buildReport({
      fileName: file?.name ?? '-', time: nowText(), batches: ctx?.batches ?? [], other: ctx?.other ?? [],
      sap: ctx?.sap, result, error,
    });
    saveAs(new Blob([text], { type: 'text/markdown;charset=utf-8' }), 'production_import_report.md');
  };
  // backend ส่งแถวเป็น array — key ของคอลัมน์จึงเป็นลำดับช่อง
  const downloadSheets = (name, sheets) => exportWorkbook(
    `${name}.xlsx`,
    sheets.map((sh) => ({ ...sh, header: sh.header.map((label, key) => ({ key, label })) })),
  );

  return (
    <Card className="mt-4">
      <Card.Header className="fw-bold">
        <i className="bi bi-clipboard-data me-2" aria-hidden="true" />
        Production Result (Excel รายวัน + Order จาก SAP)
      </Card.Header>
      <Card.Body>
        <p className="text-muted small mb-2">
          ใช้ไฟล์ MSE DAILY PRO DASHBOARD — ดึง Order ตาม C/O NO. จาก SAP, ลงยอดผลิตตามวันที่ในไฟล์,
          ตั้งจุดเริ่ม WIP และปิดใบที่ SAP รับเข้าครบ · อัปไฟล์ใหม่ซ้ำได้ ยอดไม่เบิ้ล
        </p>
        {!cfg.ok && (
          <div className="alert alert-warning py-2 small" role="alert">
            ยังไม่ได้ตั้งค่า SAP — ขาด {cfg.missing.join(', ')} ใน frontend/.env
          </div>
        )}
        <div className="d-flex flex-wrap gap-2 align-items-center">
          <Form.Control
            type="file"
            accept=".xlsx"
            size="sm"
            style={{ maxWidth: 380 }}
            aria-label="ไฟล์ Production Result"
            disabled={disabled}
            onChange={(e) => pick(e.target.files[0] ?? null)}
          />
          <Button size="sm" className="btn-mse" disabled={disabled || !file || !cfg.ok} onClick={check}>
            <i className="bi bi-cloud-download me-1" aria-hidden="true" />
            {sapIncomplete ? 'ดึงใบที่เหลือและตรวจสอบ' : 'ดึง SAP และตรวจสอบ'}
          </Button>
        </div>

        {working && (
          <div className="mt-3 small" role="status">
            <Spinner size="sm" animation="border" className="me-2" />
            {step} {progress && `${progress.done}/${progress.total}`}
            {progress && progress.total > 0 && (
              <ProgressBar className="mt-2" now={(progress.done / progress.total) * 100} aria-label="ความคืบหน้าการดึง SAP" />
            )}
          </div>
        )}
        {error && <div className="alert alert-danger py-2 small mt-3 mb-0" role="alert">{error}</div>}
        {!working && sapIncomplete && (
          <div className="alert alert-warning py-2 small mt-3 mb-0">
            ดึง SAP ได้ {n(sapCount.ok.length + sapCount.empty.length)} จาก {n(ctx.batches.length)} ใบ — กดดึงใบที่เหลืออีกครั้งได้
          </div>
        )}

        {!working && result && (
          <div className="mt-3">
            {result.committed && (
              <div className="alert alert-success py-2 small" role="status">
                <i className="bi bi-check-circle-fill me-2" aria-hidden="true" />
                บันทึกแล้ว — ไปที่หน้า Orders แล้วกด Replan เพื่อวางแผนใหม่
              </div>
            )}
            <Table size="sm" borderless className="mb-2" style={{ maxWidth: 560 }}>
              <tbody>
                {summaryLines(result.summary).map(([label, value, , color = '']) => (
                  <tr key={label}>
                    <td className="text-muted">{label}</td>
                    <td className={`num text-end fw-semibold ${color}`}>{value}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}

        {!working && (result || error) && (
          <div className="d-flex flex-wrap gap-2 mt-3">
            {result?.ok && !result.committed && (
              <Button size="sm" className="btn-mse" disabled={disabled} onClick={askSave}>
                <i className="bi bi-save me-1" aria-hidden="true" />
                บันทึกเข้าระบบ
              </Button>
            )}
            <Button size="sm" variant="outline-secondary" onClick={downloadReport}>
              <i className="bi bi-file-earmark-text me-1" aria-hidden="true" />
              รายงาน (.md)
            </Button>
            {result && (
              <>
                <Button size="sm" variant="outline-success" onClick={() => downloadSheets('closed_orders', result.sheets.closed)}>
                  <i className="bi bi-file-earmark-excel me-1" aria-hidden="true" />
                  ใบที่ปิด
                </Button>
                <Button size="sm" variant="outline-success" onClick={() => downloadSheets('not_sap_orders', result.sheets.not_sap)}>
                  <i className="bi bi-file-earmark-excel me-1" aria-hidden="true" />
                  C/O ที่ไม่ใช่เลข SAP
                </Button>
              </>
            )}
          </div>
        )}
      </Card.Body>
      <ConfirmModal confirm={confirm} onHide={() => setConfirm(null)} />
    </Card>
  );
};

export default ProductionResultCard;
