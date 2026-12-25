// CtReviewPage.js — "ตรวจ CT ข้ามรุ่น": ทุกแถว machine_config ทุก model ในตารางเดียว
// กรองหาแถวที่น่าสงสัย (เช่น CM1 ที่ CT ยังเป็นค่า default 10) แก้ในช่อง หรือเลือกหลายแถวแล้วตั้งค่าทีเดียว
// แล้วกดบันทึกครั้งเดียว (PUT /routing_review/times — transaction เดียวฝั่ง backend)
//
// ⚠️ แก้ได้เฉพาะเวลา 3 ช่อง — เครื่อง/จิ๊ก/เปิดปิด/ลำดับ ยังทำที่หน้า Routing Config (ลิงก์ที่ชื่อรุ่น)
// edits ผูกกับ id แถว ไม่ใช่ตำแหน่งในตาราง จึงเปลี่ยนตัวกรองได้โดยของที่แก้ค้างไม่หาย
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Container, Table, Form, Button, Badge, Spinner, InputGroup, Alert } from 'react-bootstrap';
import { apiCall, getCurrentUser } from '../../api/client';
import PageHeader from '../../components/shared/PageHeader';
import ConfirmModal from '../../components/shared/ConfirmModal';
import ToastHost, { useToast } from '../../components/shared/ToastHost';
import { FilterBar, useDataTable } from '../../components/table/useDataTable';
import { NoMatchRow, SearchBox } from '../../components/shared/useListTable';
import {
  TIME_FIELDS, DEFAULT_CT, filterRows, valueOf, setEdit, applyBulk,
  findProblems, buildPayload, editSummary,
} from './ctReview';

const PAGE_SIZE = 200;
const FIELD_LABEL = { cycle_time: 'CT', handling_time: 'หยิบจับ', setup_time: 'Setup' };
const EMPTY_FILTER = {
  q: '', onlyDefaultCt: false, onlyMinuteUnit: false, hideInactive: false,
};
// ⚠️ อ่านค่าจากฐานข้อมูล ไม่ใช่ค่าที่กำลังพิมพ์ — ไม่งั้นแถวจะกระโดด/หายจากตารางกลางคันตอนพิมพ์ CT
const COLS = {
  model: { get: (r) => r.model },
  flow: { get: (r) => Number(r.flow_index) },
  step: { get: (r) => Number(r.step_index) },
  step_name: { get: (r) => r.step_name, text: (r) => r.step_name ?? 'ไม่มี routing' },
  alt: { get: (r) => Number(r.alternative_index) },
  machine: { get: (r) => r.machine },
  cycle_time: { get: (r) => Number(r.cycle_time) },
  handling_time: { get: (r) => Number(r.handling_time) },
  setup_time: { get: (r) => Number(r.setup_time) },
  unit: { get: (r) => (r.is_day_unit ? 'วัน' : 'นาที/ชิ้น') },
};
const TOGGLES = [
  { key: 'onlyDefaultCt', label: `เฉพาะ CT = ${DEFAULT_CT}`, title: 'CT ที่อาจเป็นค่าแทนตอนหา CT จริงไม่เจอ' },
  { key: 'onlyMinuteUnit', label: 'ซ่อนขั้นที่คิดเป็นวัน', title: 'เหลือเฉพาะเครื่องที่คิดเป็นนาที/ชิ้น' },
  { key: 'hideInactive', label: 'ซ่อนเครื่องที่ปิดใช้งาน', title: 'ไม่แสดงเครื่องที่ปิดใช้งานใน Routing Config' },
];
const routingLink = (model) =>
  `${process.env.PUBLIC_URL || ''}/routing-config?model=${encodeURIComponent(model)}`;

const CtReviewPage = () => {
  const canEdit = ['ADMIN', 'PLANNER'].includes(getCurrentUser()?.role);
  const { toast, showToast, hideToast } = useToast();
  const [rows, setRows] = useState([]);
  const [hasHandling, setHasHandling] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState(EMPTY_FILTER);
  const [page, setPage] = useState(0);
  const [edits, setEdits] = useState({});
  const [selected, setSelected] = useState(() => new Set());
  const [bulk, setBulk] = useState({ cycle_time: '', handling_time: '', setup_time: '' });
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiCall('/routing_review');
      setRows(res.rows || []);
      setHasHandling(res.has_handling !== false);
      setEdits({});
      setSelected(new Set());
    } catch (err) {
      setRows([]);
      showToast(err.message, 'danger');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);

  const dirty = Object.keys(edits).length > 0;
  // ปิดแท็บ/รีเฟรชตอนยังมีของค้าง — ถามก่อน
  useEffect(() => {
    if (!dirty) return undefined;
    const h = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const pageFiltered = useMemo(() => filterRows(rows, filter), [rows, filter]);
  const dt = useDataTable(pageFiltered, COLS);
  const filtered = dt.rows;
  useEffect(() => setPage(0), [dt.resetKey]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const problems = useMemo(() => findProblems(edits), [edits]);
  const hasProblems = Object.keys(problems).length > 0;
  const summary = useMemo(() => editSummary(edits, rows), [edits, rows]);
  const defaultCount = useMemo(
    () => rows.filter((r) => !r.is_day_unit && Number(r.cycle_time) === DEFAULT_CT).length,
    [rows]
  );

  const clearAll = () => { setFilter(EMPTY_FILTER); setPage(0); dt.clear(); };
  const updateFilter = (patch) => { setFilter((f) => ({ ...f, ...patch })); setPage(0); };

  const toggleRow = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  // ติ๊กไว้แล้วกรองทีหลัง — "ใช้กับแถวที่เลือก" ยังโดนแถวที่มองไม่เห็น ต้องบอกในแถบล่าง
  const hiddenSelected = selected.size - filtered.filter((r) => selected.has(r.id)).length;
  const allFilteredSelected = filtered.length > 0 && filtered.every((r) => selected.has(r.id));
  const selectAllFiltered = () => setSelected((prev) => {
    const next = new Set(prev);
    if (allFilteredSelected) filtered.forEach((r) => next.delete(r.id));
    else filtered.forEach((r) => next.add(r.id));
    return next;
  });

  const applyToSelected = () => {
    const targets = rows.filter((r) => selected.has(r.id));
    setEdits((e) => applyBulk(e, targets, bulk));
    showToast(`ใส่ค่าให้ ${targets.length} แถวแล้ว (ยังไม่บันทึก — กด "บันทึก" เพื่อเขียนลงฐานข้อมูล)`, 'info');
  };

  const doSave = useCallback(async () => {
    setSaving(true);
    try {
      const res = await apiCall('/routing_review/times', { method: 'PUT', body: JSON.stringify(buildPayload(edits)) });
      showToast(`${res.message || 'บันทึกแล้ว'} — กด Replan ที่หน้า Orders เพื่อให้แผนใช้ค่าใหม่`, 'success');
      await load();
    } catch (err) {
      showToast(err.message, 'danger');
    } finally {
      setSaving(false);
    }
  }, [edits, load, showToast]);

  const askSave = () => setConfirm({
    title: 'บันทึกเวลาที่แก้',
    body: `จะแก้ ${summary.rowCount} แถว ใน ${summary.modelCount} รุ่น ยืนยันไหม?`,
    confirmLabel: 'บันทึก',
    variant: 'primary',
    onConfirm: doSave,
  });
  const askDiscard = () => setConfirm({
    title: 'ทิ้งค่าที่แก้',
    body: `ค่าที่แก้ไว้ ${summary.rowCount} แถวจะหายทั้งหมด และโหลดข้อมูลใหม่จากฐานข้อมูล`,
    confirmLabel: 'ทิ้งแล้วโหลดใหม่',
    variant: 'danger',
    onConfirm: load,
  });

  const fields = hasHandling ? TIME_FIELDS : TIME_FIELDS.filter((f) => f !== 'handling_time');

  return (
    <Container fluid className="py-3">
      <PageHeader
        icon="bi-stopwatch"
        title="ตรวจ CT ข้ามรุ่น"
        subtitle="ดู/แก้ Cycle time, เวลาหยิบจับ, Setup ของทุกรุ่นในตารางเดียว — เครื่อง/จิ๊ก/ลำดับ step แก้ที่หน้า Routing Config"
        actions={canEdit && (
          <div className="d-flex gap-2">
            <Button variant="outline-secondary" onClick={dirty ? askDiscard : load} disabled={saving || loading}>
              <i className="bi bi-arrow-clockwise me-1" aria-hidden="true" />{dirty ? 'ทิ้งที่แก้' : 'โหลดใหม่'}
            </Button>
            <Button className="btn-mse" onClick={askSave} disabled={!dirty || hasProblems || saving}>
              {saving ? <Spinner size="sm" className="me-1" /> : <i className="bi bi-save me-1" aria-hidden="true" />}
              บันทึก{dirty && ` (${summary.rowCount})`}
            </Button>
          </div>
        )}
      />

      {!loading && defaultCount > 0 && (
        <Alert variant="warning" className="py-2">
          <i className="bi bi-exclamation-triangle me-1" aria-hidden="true" />
          มี <strong className="num">{defaultCount}</strong> แถวที่ CT = {DEFAULT_CT} นาที (อาจเป็นค่าที่ใส่แทนตอนหา CT จริงไม่เจอ)
          <Button
            size="sm" variant="link" className="py-0"
            onClick={() => { dt.clear(); updateFilter({ ...EMPTY_FILTER, onlyDefaultCt: true, onlyMinuteUnit: true }); }}
          >
            กรองดูเฉพาะแถวเหล่านี้
          </Button>
        </Alert>
      )}

      <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
        <SearchBox value={filter.q} onChange={(q) => updateFilter({ q })} placeholder="ค้นหารุ่น / step / เครื่อง" />
        {TOGGLES.map((t) => (
          <button
            key={t.key} type="button" aria-pressed={filter[t.key]} title={t.title}
            className={`mc-filter-chip ${filter[t.key] ? 'active' : ''}`}
            onClick={() => updateFilter({ [t.key]: !filter[t.key] })}
          >
            {t.label}
          </button>
        ))}
      </div>
      <FilterBar dt={dt} />

      {loading ? (
        <div className="text-center py-5"><Spinner /></div>
      ) : (
        <>
          <div className="small text-muted mb-1 num">
            แสดง {filtered.length === 0 ? 0 : safePage * PAGE_SIZE + 1}-{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} จาก {filtered.length} แถว
            {filtered.length !== rows.length && ` (ทั้งหมด ${rows.length})`}
          </div>
          <div className="mc-freeze">
            <Table size="sm" bordered hover className="align-middle">
              <thead>
                <tr>
                  {canEdit && (
                    <th style={{ width: 36 }}>
                      <Form.Check
                        aria-label="เลือกทุกแถวที่กรองอยู่"
                        title={`เลือก/ยกเลิกทั้ง ${filtered.length} แถวที่กรองอยู่ (ทุกหน้า)`}
                        checked={allFilteredSelected}
                        disabled={filtered.length === 0}
                        onChange={selectAllFiltered}
                      />
                    </th>
                  )}
                  {dt.th('model', 'รุ่น')}
                  {dt.th('flow', 'Flow')}
                  {dt.th('step', 'Step')}
                  {dt.th('step_name', 'ชื่อ step')}
                  {dt.th('alt', 'ทางเลือก')}
                  {dt.th('machine', 'เครื่อง')}
                  {fields.map((f) => dt.th(f, FIELD_LABEL[f], { style: { width: 125 } }))}
                  {dt.th('unit', 'หน่วย CT')}
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 && (
                  <NoMatchRow colSpan={(canEdit ? 8 : 7) + fields.length} onClear={rows.length > 0 ? clearAll : undefined} />
                )}
                {pageRows.map((r) => (
                  <tr key={r.id} className={selected.has(r.id) ? 'mc-row-selected' : r.is_active === false ? 'text-muted' : undefined}>
                    {canEdit && (
                      <td>
                        <Form.Check aria-label={`เลือก ${r.model} ${r.machine}`} checked={selected.has(r.id)} onChange={() => toggleRow(r.id)} />
                      </td>
                    )}
                    <td className="num"><a href={routingLink(r.model)} target="_blank" rel="noreferrer">{r.model}</a></td>
                    <td className="num">{r.flow_index}</td>
                    <td className="num">{r.step_index}</td>
                    <td>{r.step_name ?? <Badge bg="danger">ไม่มี routing</Badge>}</td>
                    <td className="num">{r.alternative_index}</td>
                    <td>
                      {r.machine}
                      {r.is_active === false && <Badge bg="secondary" className="ms-1">ปิดใช้งาน</Badge>}
                    </td>
                    {fields.map((f) => {
                      const edited = edits[r.id]?.[f] !== undefined;
                      const problem = problems[r.id]?.[f];
                      // ขั้นที่คิดเป็นวัน engine ไม่ใช้เวลาหยิบจับเลย — ล็อกไว้ไม่ให้แก้แล้วเข้าใจผิด
                      const locked = f === 'handling_time' && r.is_day_unit;
                      return (
                        <td key={f} className={edited ? 'bg-warning-subtle' : undefined}>
                          {canEdit && !locked ? (
                            <Form.Control
                              size="sm" type="number" min="0" step="any"
                              aria-label={`${FIELD_LABEL[f]} ${r.model} ${r.machine}`}
                              className={['num', edited ? 'bg-warning-subtle' : null, problem ? 'is-invalid' : null].filter(Boolean).join(' ')}
                              value={valueOf(edits, r, f) ?? ''}
                              onChange={(e) => setEdits((ed) => setEdit(ed, r, f, e.target.value))}
                            />
                          ) : (
                            <span className="num">{locked ? '-' : r[f]}</span>
                          )}
                          {problem && <div className="invalid-feedback d-block small">{problem}</div>}
                        </td>
                      );
                    })}
                    <td>{r.is_day_unit ? <Badge bg="info">วัน</Badge> : <span className="small">นาที/ชิ้น</span>}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          {pageCount > 1 && (
            <div className="d-flex gap-2 align-items-center">
              <Button size="sm" variant="outline-secondary" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>ก่อนหน้า</Button>
              <span className="small num">หน้า {safePage + 1} / {pageCount}</span>
              <Button size="sm" variant="outline-secondary" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>ถัดไป</Button>
            </div>
          )}
        </>
      )}

      {/* เครื่องมือตั้งค่าหลายแถว — โผล่เฉพาะตอนมีแถวที่เลือก */}
      {canEdit && selected.size > 0 && (
        <div className="mc-selection-bar">
          <span>
            เลือกอยู่ <strong className="num">{selected.size}</strong> แถว{hiddenSelected > 0 && <span className="text-danger"> (ถูกกรองซ่อนอยู่ {hiddenSelected} แถว)</span>}
            <Button size="sm" variant="link" onClick={() => setSelected(new Set())}>ล้างที่เลือก</Button>
          </span>
          <div className="d-flex flex-wrap gap-2 align-items-center">
            {fields.map((f) => (
              <InputGroup size="sm" key={f} style={{ width: 150 }}>
                <InputGroup.Text>{FIELD_LABEL[f]}</InputGroup.Text>
                <Form.Control
                  type="number" min="0" step="any" aria-label={`ตั้ง ${FIELD_LABEL[f]} ให้แถวที่เลือก`}
                  value={bulk[f]} onChange={(e) => setBulk((b) => ({ ...b, [f]: e.target.value }))}
                />
              </InputGroup>
            ))}
            <Button
              size="sm" className="btn-mse" onClick={applyToSelected}
              disabled={fields.every((f) => String(bulk[f]).trim() === '')}
            >
              <i className="bi bi-check2-all me-1" aria-hidden="true" />ใช้กับแถวที่เลือก
            </Button>
            <span className="text-muted small">ช่องที่เว้นว่าง = ไม่เปลี่ยน</span>
          </div>
        </div>
      )}

      <ConfirmModal confirm={confirm} onHide={() => setConfirm(null)} />
      <ToastHost toast={toast} onClose={hideToast} />
    </Container>
  );
};

export default CtReviewPage;
