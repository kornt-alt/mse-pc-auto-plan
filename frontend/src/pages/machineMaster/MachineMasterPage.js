// MachineMasterPage.js — ทะเบียนเครื่องจักร (2026-12-22)
// หนึ่งแถวต่อเครื่อง: หน่วย (วัน/นาที), ที่มาของหน่วย, กลุ่ม, หมายเหตุ, ใช้กี่รุ่น, ปฏิทินถึงวันไหน
// หน่วยที่ตั้งที่นี่ชนะ keyword ใน .env (SCHED_DAY_UNIT_KEYWORDS) และมีผลกับแผนรอบถัดไปโดยไม่ต้อง restart
//
// ⚠️ ไม่มีสวิตช์เปิด/ปิดเครื่องโดยตั้งใจ — ใช้ is_active รายแถวที่ Routing Config หรือปฏิทิน 0
// ⚠️ เปลี่ยนหน่วยแล้ว CT ไม่ถูกแปลง — ข้อความยืนยันต้องบอกทุกครั้ง (unitChangeMessage)
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Container, Card, Table, Form, Button, Badge, Spinner, Alert, Modal } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { apiCall, getCurrentUser } from '../../api/client';
import PageHeader from '../../components/shared/PageHeader';
import ConfirmModal from '../../components/shared/ConfirmModal';
import ToastHost, { useToast } from '../../components/shared/ToastHost';
import { FilterBar, useDataTable } from '../../components/table/useDataTable';
import { NoMatchRow, SearchBox } from '../../components/shared/useListTable';
import { UNIT_LABEL, filterMachines, countMachines, unitChangeMessage } from './machineMaster';

const calendarText = (r) =>
  (r.needs_calendar ? 'ไม่มีปฏิทิน' : r.unit === 'DAY' ? 'ไม่ใช้' : r.calendar_last_date || '');
const COLS = {
  machine: { get: (r) => r.machine },
  unit: { get: (r) => UNIT_LABEL[r.unit] || '' },
  source: { get: (r) => (r.registered ? 'ทะเบียน' : 'keyword ใน .env') },
  group: { get: (r) => r.machine_group },
  note: { get: (r) => r.note },
  models: { get: (r) => Number(r.model_count) || 0 },
  calendar: { get: calendarText },
};

const MachineMasterPage = () => {
  const canEdit = ['ADMIN', 'PLANNER'].includes(getCurrentUser()?.role);
  const { toast, showToast, hideToast } = useToast();
  const [rows, setRows] = useState([]);
  const [hasTable, setHasTable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [form, setForm] = useState(null); // { machine, unit, machine_group, note }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiCall('/machine-master');
      setRows(res.rows || []);
      setHasTable(res.has_table !== false);
    } catch (err) {
      showToast(err.message, 'danger');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(() => countMachines(rows), [rows]);
  const shown = useMemo(() => filterMachines(rows, { text, onlyAttention }), [rows, text, onlyAttention]);
  const dt = useDataTable(shown, COLS);
  const writable = canEdit && hasTable;
  const clearAll = () => { setText(''); setOnlyAttention(false); dt.clear(); };

  const run = async (fn) => {
    setBusy(true);
    try {
      const res = await fn();
      showToast(res?.message || 'บันทึกแล้ว', 'success');
      await load();
    } catch (err) {
      showToast(err.message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const save = (body) =>
    run(() => apiCall('/machine-master', { method: 'PUT', body: JSON.stringify(body) }));

  const askUnit = (row, unit) => {
    if (!unit || unit === row.unit) return;
    setConfirm({
      title: 'เปลี่ยนหน่วยเครื่อง',
      body: unitChangeMessage(row, unit),
      confirmLabel: 'เปลี่ยนหน่วย',
      variant: 'warning',
      onConfirm: () => save({ machine: row.machine, unit, machine_group: row.machine_group, note: row.note }),
    });
  };

  const askRemove = (row) =>
    setConfirm({
      title: 'เอาออกจากทะเบียน',
      body:
        `${row.machine} จะกลับไปใช้หน่วยตาม keyword ใน .env (${UNIT_LABEL[row.keyword_unit] || '-'})` +
        (row.keyword_unit && row.keyword_unit !== row.unit
          ? `\n\nหน่วยจะเปลี่ยน:\n${unitChangeMessage(row, row.keyword_unit === 'MIXED' ? row.unit : row.keyword_unit)}`
          : ''),
      confirmLabel: 'เอาออก',
      variant: 'danger',
      onConfirm: () =>
        run(() => apiCall(`/machine-master?machine=${encodeURIComponent(row.machine)}`, { method: 'DELETE' })),
    });

  const askRegisterAll = () =>
    setConfirm({
      title: 'ลงทะเบียนทั้งหมดตามค่าปัจจุบัน',
      body:
        `ลงทะเบียน ${counts.unregistered - counts.mixed} เครื่องด้วยหน่วยที่ระบบใช้อยู่ตอนนี้ — แผนไม่เปลี่ยน` +
        (counts.mixed ? `\nเครื่องที่หน่วยปนกัน ${counts.mixed} เครื่องจะถูกข้าม ต้องเลือกเอง` : ''),
      confirmLabel: 'ลงทะเบียน',
      variant: 'primary',
      onConfirm: () => run(() => apiCall('/machine-master/register-all', { method: 'POST' })),
    });

  const openForm = (row) =>
    setForm({
      machine: row.machine,
      unit: row.unit === 'MIXED' ? 'MINUTE' : row.unit,
      machine_group: row.machine_group || '',
      note: row.note || '',
      isNew: !row.registered,
    });

  // ลงทะเบียนด้วยหน่วยที่ต่างจากที่ระบบใช้อยู่ (หรือเครื่องที่ปนกัน) = แผนเปลี่ยน → ต้องยืนยันพร้อมคำเตือน CT
  const submitForm = () => {
    const body = form;
    setForm(null);
    const row = rows.find((r) => r.machine === body.machine);
    const payload = { machine: body.machine, unit: body.unit, machine_group: body.machine_group, note: body.note };
    if (row && body.isNew && (row.unit === 'MIXED' || row.unit !== body.unit)) {
      setConfirm({
        title: 'ลงทะเบียนด้วยหน่วยใหม่',
        body: unitChangeMessage(row, body.unit),
        confirmLabel: 'ลงทะเบียน',
        variant: 'warning',
        onConfirm: () => save(payload),
      });
      return;
    }
    save(payload);
  };

  return (
    <Container fluid className="py-3">
      <PageHeader
        icon="bi-cpu"
        title="Machine Master"
        subtitle="ทะเบียนเครื่องจักร — เครื่องไหนคิดเป็นวัน (lead time) หรือนาที/ชิ้น (ใช้ปฏิทิน) · ตั้งที่นี่ชนะ keyword ใน .env"
        actions={
          <div className="d-flex gap-2">
            <Button variant="outline-secondary" onClick={load} disabled={loading || busy}>
              <i className="bi bi-arrow-clockwise me-1" aria-hidden="true" />โหลดใหม่
            </Button>
            {writable && counts.unregistered > counts.mixed && (
              <Button className="btn-mse" onClick={askRegisterAll} disabled={busy}>
                <i className="bi bi-check2-all me-1" aria-hidden="true" />
                ลงทะเบียนทั้งหมดตามค่าปัจจุบัน ({counts.unregistered - counts.mixed})
              </Button>
            )}
          </div>
        }
      />

      {!loading && !hasTable && (
        <Alert variant="warning" className="py-2">
          ยังไม่ได้สร้างตาราง machine_master — หน่วยทุกเครื่องมาจาก keyword ใน .env (แก้ที่หน้านี้ไม่ได้)
          · ให้ผู้ดูแลรัน <code>npm run db:apply</code> ที่ backend
        </Alert>
      )}
      {!loading && counts.needsCalendar > 0 && (
        <Alert variant="danger" className="py-2">
          <i className="bi bi-calendar-x me-2" aria-hidden="true" />
          {counts.needsCalendar} เครื่องคิดเป็นนาที/ชิ้นแต่ไม่มีวันทำงานในปฏิทิน — งานที่ลงเครื่องเหล่านี้จะหลุดแผน
          (รายงานว่า "เครื่องเต็ม") · ไปที่ <Link to="/calendar">Calendar</Link> แล้วกด Generate
        </Alert>
      )}
      {!loading && counts.mixed > 0 && (
        <Alert variant="warning" className="py-2">
          {counts.mixed} เครื่องมี step ที่คิดเป็นวันและเป็นนาทีปนกัน (ตาม keyword) — ต้องเลือกหน่วยเอง
        </Alert>
      )}

      <Card>
        <Card.Body>
          <div className="d-flex flex-wrap gap-3 align-items-center mb-2">
            <SearchBox value={text} onChange={setText} placeholder="ค้นหาเครื่อง / กลุ่ม" maxWidth={260} />
            <Form.Check
              id="mm-attention"
              type="switch"
              label="เฉพาะที่ต้องดูแล"
              checked={onlyAttention}
              onChange={(e) => setOnlyAttention(e.target.checked)}
            />
            <span className="text-muted small ms-auto">
              ทั้งหมด {counts.total} เครื่อง · ลงทะเบียนแล้ว {counts.registered}
            </span>
          </div>

          <FilterBar dt={dt} />
          {loading ? (
            <div className="text-center py-4"><Spinner /></div>
          ) : (
            <div className="mc-freeze">
            <Table size="sm" hover className="align-middle mb-0">
              <thead>
                <tr>
                  {dt.th('machine', 'เครื่อง')}
                  {dt.th('unit', 'หน่วย', { style: { width: 170 } })}
                  {dt.th('source', 'ที่มา')}
                  {dt.th('group', 'กลุ่ม')}
                  {dt.th('note', 'หมายเหตุ')}
                  {dt.th('models', 'ใช้ในกี่รุ่น', { className: 'text-end' })}
                  {dt.th('calendar', 'ปฏิทินถึง')}
                  {writable && <th />}
                </tr>
              </thead>
              <tbody>
                {dt.rows.map((r) => (
                  <tr key={r.machine}>
                    <td className="fw-semibold">
                      {r.machine}
                      {!r.in_routing && <Badge bg="secondary" className="ms-2">ไม่มีใน routing</Badge>}
                    </td>
                    <td>
                      {writable && r.registered ? (
                        <Form.Select
                          size="sm"
                          aria-label={`หน่วยของ ${r.machine}`}
                          value={r.unit}
                          disabled={busy}
                          onChange={(e) => askUnit(r, e.target.value)}
                        >
                          <option value="MINUTE">{UNIT_LABEL.MINUTE}</option>
                          <option value="DAY">{UNIT_LABEL.DAY}</option>
                        </Form.Select>
                      ) : (
                        <Badge bg={r.unit === 'DAY' ? 'info' : r.unit === 'MIXED' ? 'warning' : 'light'} text={r.unit === 'DAY' ? undefined : 'dark'}>
                          {UNIT_LABEL[r.unit] || '-'}
                        </Badge>
                      )}
                    </td>
                    <td className="small">
                      {r.registered ? 'ทะเบียน' : <span className="text-muted">keyword ใน .env</span>}
                    </td>
                    <td className="small">{r.machine_group || <span className="text-muted">-</span>}</td>
                    <td className="small">{r.note || ''}</td>
                    <td className="num text-end">{r.model_count}</td>
                    <td className="small">
                      {r.needs_calendar ? (
                        <Badge bg="danger">ไม่มีปฏิทิน</Badge>
                      ) : r.unit === 'DAY' ? (
                        <span className="text-muted">ไม่ใช้</span>
                      ) : (
                        r.calendar_last_date || '-'
                      )}
                    </td>
                    {writable && (
                      <td className="text-nowrap text-end">
                        <Button size="sm" variant="outline-primary" className="me-1" onClick={() => openForm(r)} disabled={busy}>
                          {r.registered ? 'แก้' : 'ลงทะเบียน'}
                        </Button>
                        {r.registered && (
                          <Button size="sm" variant="outline-danger" onClick={() => askRemove(r)} disabled={busy}
                            aria-label={`เอา ${r.machine} ออกจากทะเบียน`}>
                            <i className="bi bi-x-lg" aria-hidden="true" />
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {dt.rows.length === 0 && (
                  <NoMatchRow colSpan={writable ? 8 : 7} text="ไม่พบเครื่อง" onClear={rows.length > 0 ? clearAll : undefined} />
                )}
              </tbody>
            </Table>
            </div>
          )}
        </Card.Body>
      </Card>

      <Modal show={!!form} onHide={() => setForm(null)} centered>
        <Modal.Header closeButton>
          <Modal.Title style={{ fontSize: '1.1rem' }}>{form?.isNew ? 'ลงทะเบียน' : 'แก้'} {form?.machine}</Modal.Title>
        </Modal.Header>
        {form && (
          <Modal.Body>
            {form.isNew && (
              <Form.Group className="mb-2">
                <Form.Label>หน่วย</Form.Label>
                <Form.Select aria-label="หน่วยที่จะลงทะเบียน" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                  <option value="MINUTE">{UNIT_LABEL.MINUTE}</option>
                  <option value="DAY">{UNIT_LABEL.DAY}</option>
                </Form.Select>
              </Form.Group>
            )}
            <Form.Group className="mb-2">
              <Form.Label>กลุ่ม</Form.Label>
              <Form.Control value={form.machine_group} maxLength={100}
                onChange={(e) => setForm({ ...form, machine_group: e.target.value })} />
            </Form.Group>
            <Form.Group>
              <Form.Label>หมายเหตุ</Form.Label>
              <Form.Control value={form.note} maxLength={255}
                onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </Form.Group>
          </Modal.Body>
        )}
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setForm(null)}>ยกเลิก</Button>
          <Button className="btn-mse" onClick={submitForm}>บันทึก</Button>
        </Modal.Footer>
      </Modal>

      <ConfirmModal confirm={confirm} onHide={() => setConfirm(null)} />
      <ToastHost toast={toast} onClose={hideToast} />
    </Container>
  );
};

export default MachineMasterPage;
