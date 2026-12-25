// PlanRunsDialog — "ประวัติแผน": รุ่นของแผนที่ถูกบันทึกจริง (RUN / REPLAN / ROLLBACK) จาก plan_runs
//
// เลือกรุ่น → OrderControlTower โหลด GET /schedule/runs/:id แล้วเปิด PlanPreviewDialog (mode='rollback')
// ให้เทียบกับแผนปัจจุบันก่อน — การย้อนจริงเกิดตอนกดยืนยันในไดอะล็อกนั้นเท่านั้น ไม่ใช่ที่นี่
// ไม่มีตาราง (503) → โชว์ข้อความจาก backend ตรง ๆ (บอกให้ไปรัน DDL ใน CHANGELOG.md)
import React, { useState, useEffect } from 'react';
import { Modal, Table, Button, Spinner, Alert } from 'react-bootstrap';
import { apiCall } from '../../api/client';
import { FilterBar, useDataTable } from '../../components/table/useDataTable';
import { NoMatchRow } from '../../components/shared/useListTable';

const KIND_META = {
  RUN: { label: 'Run', chip: 'chip-info' },
  REPLAN: { label: 'Replan', chip: 'chip-info' },
  ROLLBACK: { label: 'ย้อนกลับ', chip: 'chip-warn' },
  AUTO: { label: 'Replan อัตโนมัติ', chip: 'chip-info' },
};

const fmtWhen = (v) => (v ? String(v).replace('T', ' ').slice(0, 16) : '-');

const COLS = {
  id: { get: (r) => Number(r.id) },
  when: { get: (r) => (r.created_at ? fmtWhen(r.created_at) : '') },
  by: { get: (r) => r.created_by },
  kind: { get: (r) => KIND_META[r.kind]?.label || r.kind },
  batch: { get: (r) => Number(r.batch_count) || 0 },
  late: { get: (r) => Number(r.late_count) || 0 },
  unplanned: { get: (r) => Number(r.unplanned_count) || 0 },
};

const PlanRunsDialog = ({ show, onHide, onPick, canRollback }) => {
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const dt = useDataTable(runs, COLS);
  // แผนปัจจุบัน = รุ่นใหม่สุดจาก backend — ห้ามดูจากตำแหน่งแถว เพราะผู้ใช้เรียง/กรองได้
  const currentId = runs[0]?.id;

  useEffect(() => {
    if (!show) return;
    let alive = true;
    setLoading(true);
    setError('');
    apiCall('/schedule/runs')
      .then((data) => { if (alive) setRuns(Array.isArray(data) ? data : []); })
      .catch((err) => { if (alive) { setRuns([]); setError(err.message); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [show]);

  return (
    <Modal show={show} onHide={onHide} size="lg" centered scrollable>
      <Modal.Header closeButton>
        <Modal.Title style={{ fontSize: 'var(--fs-section)' }}>
          <i className="bi bi-clock-history me-2" aria-hidden="true" />
          ประวัติแผน
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {loading ? (
          <div className="text-center py-4"><Spinner animation="border" /></div>
        ) : error ? (
          <Alert variant="warning" className="mb-0">{error}</Alert>
        ) : runs.length === 0 ? (
          <div className="text-center text-muted py-4">ยังไม่มีประวัติ — ประวัติเริ่มเก็บตั้งแต่ Replan ครั้งถัดไป</div>
        ) : (
          <>
            <FilterBar dt={dt} />
            <div className="mc-freeze mb-2" style={{ maxHeight: '60vh' }}>
            <Table size="sm" bordered hover className="align-middle">
              <thead>
                <tr>
                  {dt.th('id', '#', { filterable: false })}
                  {dt.th('when', 'เวลา', { filterable: false })}
                  {dt.th('by', 'โดย')}
                  {dt.th('kind', 'ชนิด')}
                  {dt.th('batch', 'Batch', { className: 'text-end', filterable: false })}
                  {dt.th('late', 'ช้า', { className: 'text-end', filterable: false })}
                  {dt.th('unplanned', 'วางไม่ลง', { className: 'text-end', filterable: false })}
                  <th />
                </tr>
              </thead>
              <tbody>
                {dt.rows.length === 0 && <NoMatchRow colSpan={8} onClear={dt.clear} />}
                {dt.rows.map((r) => {
                  const k = KIND_META[r.kind] || { label: r.kind, chip: 'chip-muted' };
                  return (
                    <tr key={r.id}>
                      <td className="num">{r.id}</td>
                      <td className="num">{fmtWhen(r.created_at)}</td>
                      <td>{r.created_by || '-'}</td>
                      <td>
                        <span className={`chip ${k.chip}`}>{k.label}</span>
                        {r.restored_from ? <span className="small text-muted ms-1">จาก #{r.restored_from}</span> : null}
                        {r.id === currentId ? <span className="chip chip-ok ms-1">ปัจจุบัน</span> : null}
                      </td>
                      <td className="num text-end">{r.batch_count}</td>
                      <td className={`num text-end ${r.late_count > 0 ? 'text-danger' : ''}`}>{r.late_count}</td>
                      <td className={`num text-end ${r.unplanned_count > 0 ? 'text-danger fw-bold' : ''}`}>{r.unplanned_count}</td>
                      <td className="text-end">
                        {r.id !== currentId && (
                          <Button size="sm" variant="outline-warning" onClick={() => onPick(r)}>
                            <i className="bi bi-arrow-counterclockwise me-1" aria-hidden="true" />
                            {canRollback ? 'เทียบ / ย้อนกลับ' : 'เทียบ'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            </div>
            <div className="small text-muted">
              ย้อนกลับ = เขียนแผนรุ่นนั้นกลับเป็นแผนปัจจุบัน (ไม่รัน engine ใหม่) · ออเดอร์ที่ปิดไปแล้วจะถูกตัดออก
              · ออเดอร์ที่เพิ่มหลังจากรุ่นนั้นจะไม่มีแผนจนกว่าจะ Replan
            </div>
          </>
        )}
      </Modal.Body>
    </Modal>
  );
};

export default PlanRunsDialog;
