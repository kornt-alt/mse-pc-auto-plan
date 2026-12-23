// CtReviewPage.js — "ตรวจ CT ข้ามรุ่น": ทุกแถว machine_config ทุก model ในตารางเดียว
// กรองหาแถวที่น่าสงสัย (เช่น CM1 ที่ CT ยังเป็นค่า default 10) แก้ในช่อง หรือเลือกหลายแถวแล้วตั้งค่าทีเดียว
// แล้วกดบันทึกครั้งเดียว (PUT /routing_review/times — transaction เดียวฝั่ง backend)
//
// ⚠️ แก้ได้เฉพาะเวลา 3 ช่อง — เครื่อง/จิ๊ก/เปิดปิด/ลำดับ ยังทำที่หน้า Routing Config (ลิงก์ที่ชื่อรุ่น)
// edits ผูกกับ id แถว ไม่ใช่ตำแหน่งในตาราง จึงเปลี่ยนตัวกรองได้โดยของที่แก้ค้างไม่หาย
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Container, Card, Table, Form, Button, Badge, Spinner, Dropdown, InputGroup, Alert } from 'react-bootstrap';
import { apiCall, getCurrentUser } from '../../api/client';
import PageHeader from '../../components/shared/PageHeader';
import ConfirmModal from '../../components/shared/ConfirmModal';
import ToastHost, { useToast } from '../../components/shared/ToastHost';
import {
  TIME_FIELDS, DEFAULT_CT, uniqueSorted, filterRows, valueOf, setEdit, applyBulk,
  findProblems, buildPayload, editSummary,
} from './ctReview';

const PAGE_SIZE = 200;
const FIELD_LABEL = { cycle_time: 'CT', handling_time: 'หยิบจับ', setup_time: 'Setup' };
const EMPTY_FILTER = {
  machines: [], step: '', model: '', onlyDefaultCt: false, onlyMinuteUnit: false, hideInactive: false,
};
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

  const machineOptions = useMemo(() => uniqueSorted(rows, 'machine'), [rows]);
  const filtered = useMemo(() => filterRows(rows, filter), [rows, filter]);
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

  const updateFilter = (patch) => { setFilter((f) => ({ ...f, ...patch })); setPage(0); };
  const toggleMachine = (m) =>
    updateFilter({
      machines: filter.machines.includes(m)
        ? filter.machines.filter((x) => x !== m)
        : [...filter.machines, m],
    });

  const toggleRow = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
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
            onClick={() => updateFilter({ onlyDefaultCt: true, onlyMinuteUnit: true })}
          >
            กรองดูเฉพาะแถวเหล่านี้
          </Button>
        </Alert>
      )}

      <Card className="mb-3">
        <Card.Body className="d-flex flex-wrap gap-3 align-items-end">
          <div>
            <Form.Label className="small mb-1">เครื่อง</Form.Label>
            <Dropdown autoClose="outside">
              <Dropdown.Toggle variant="outline-secondary" size="sm">
                {filter.machines.length === 0 ? 'ทุกเครื่อง' : filter.machines.join(', ')}
              </Dropdown.Toggle>
              <Dropdown.Menu style={{ maxHeight: 360, overflowY: 'auto' }}>
                {machineOptions.map((m) => (
                  <Dropdown.ItemText key={m} className="py-0">
                    <Form.Check
                      id={`ctr-m-${m}`} label={m}
                      checked={filter.machines.includes(m)}
                      onChange={() => toggleMachine(m)}
                    />
                  </Dropdown.ItemText>
                ))}
              </Dropdown.Menu>
            </Dropdown>
          </div>
          <Form.Group controlId="ctr-step">
            <Form.Label className="small mb-1">ชื่อ step</Form.Label>
            <Form.Control size="sm" value={filter.step} onChange={(e) => updateFilter({ step: e.target.value })} placeholder="เช่น 1ST" />
          </Form.Group>
          <Form.Group controlId="ctr-model">
            <Form.Label className="small mb-1">รุ่น</Form.Label>
            <Form.Control size="sm" value={filter.model} onChange={(e) => updateFilter({ model: e.target.value })} placeholder="ค้นรุ่น" />
          </Form.Group>
          <div className="d-flex flex-column gap-1 small">
            <Form.Check id="ctr-def" label={`เฉพาะ CT = ${DEFAULT_CT}`} checked={filter.onlyDefaultCt} onChange={(e) => updateFilter({ onlyDefaultCt: e.target.checked })} />
            <Form.Check id="ctr-min" label="เฉพาะเครื่องที่คิดเป็นนาที (ซ่อนขั้นที่คิดเป็นวัน)" checked={filter.onlyMinuteUnit} onChange={(e) => updateFilter({ onlyMinuteUnit: e.target.checked })} />
            <Form.Check id="ctr-act" label="ซ่อนเครื่องที่ปิดใช้งาน" checked={filter.hideInactive} onChange={(e) => updateFilter({ hideInactive: e.target.checked })} />
          </div>
          <Button size="sm" variant="link" onClick={() => updateFilter(EMPTY_FILTER)}>ล้างตัวกรอง</Button>
        </Card.Body>
      </Card>

      {canEdit && (
        <Card className="mb-3">
          <Card.Body className="d-flex flex-wrap gap-2 align-items-end">
            <div className="small me-2">
              เลือกอยู่ <strong className="num">{selected.size}</strong> แถว
              <div>
                <Button size="sm" variant="link" className="p-0" onClick={selectAllFiltered} disabled={filtered.length === 0}>
                  {allFilteredSelected ? 'ยกเลิกเลือกที่กรองอยู่' : `เลือกทั้งหมดที่กรองอยู่ (${filtered.length})`}
                </Button>
                {selected.size > 0 && (
                  <Button size="sm" variant="link" className="p-0 ms-2" onClick={() => setSelected(new Set())}>ล้างที่เลือก</Button>
                )}
              </div>
            </div>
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
              size="sm" variant="outline-primary" onClick={applyToSelected}
              disabled={selected.size === 0 || fields.every((f) => String(bulk[f]).trim() === '')}
            >
              <i className="bi bi-check2-all me-1" aria-hidden="true" />ใช้กับแถวที่เลือก
            </Button>
            <span className="text-muted small">ช่องที่เว้นว่าง = ไม่เปลี่ยน</span>
          </Card.Body>
        </Card>
      )}

      {loading ? (
        <div className="text-center py-5"><Spinner /></div>
      ) : (
        <>
          <div className="small text-muted mb-1 num">
            แสดง {filtered.length === 0 ? 0 : safePage * PAGE_SIZE + 1}-{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} จาก {filtered.length} แถว
            {filtered.length !== rows.length && ` (ทั้งหมด ${rows.length})`}
          </div>
          <div className="table-responsive">
            <Table size="sm" bordered hover className="align-middle">
              <thead className="table-light">
                <tr>
                  {canEdit && <th aria-label="เลือก" />}
                  <th>รุ่น</th><th>Flow</th><th>Step</th><th>ชื่อ step</th><th>ทางเลือก</th><th>เครื่อง</th>
                  {fields.map((f) => <th key={f} style={{ width: 110 }}>{FIELD_LABEL[f]}</th>)}
                  <th>หน่วย CT</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 && (
                  <tr><td colSpan={8 + fields.length} className="text-center text-muted py-4">ไม่มีแถวที่ตรงตัวกรอง</td></tr>
                )}
                {pageRows.map((r) => (
                  <tr key={r.id} className={r.is_active === false ? 'text-muted' : undefined}>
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

      <ConfirmModal confirm={confirm} onHide={() => setConfirm(null)} />
      <ToastHost toast={toast} onClose={hideToast} />
    </Container>
  );
};

export default CtReviewPage;
