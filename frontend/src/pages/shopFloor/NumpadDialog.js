import React, { useState, useEffect } from 'react';
import { Modal, Button, Form, Alert } from 'react-bootstrap';

// Numpad บันทึกยอด OK/NG — port จาก NumpadDialog (shop_floor_screen.dart L1810-2298)
const NG_MODES = ['DAMAGE', 'DIMENSION NG', 'DIS-COLOR', 'SCREW NG', 'MATERIAL NG', 'TOOLING NG', 'OTHER'];
const CLOSE_REASONS = [
  'หาของไม่เจอ / ชิ้นงานสูญหาย',
  'Step ก่อนหน้านับยอด/คีย์ข้อมูลผิด',
  'QA ดึงงานไปตรวจสอบ (Sample Test)',
  'หัวหน้างาน / Planner สั่งตัดจบงาน',
  'อื่นๆ',
];
const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', 'C', '0', 'DEL'];

// cap = ยอดสูงสุดที่ใส่ได้ครั้งนี้ (parent คำนวณจาก waterfall + ยอดเดิมตอน edit แล้ว)
// machineOptions = เครื่องทางเลือกของ step นี้ (GET /production/tracking) — มีมากกว่า 1 ตัว = ให้หน้างาน
//   ยืนยัน/เลือกเครื่องที่รันจริงก่อนบันทึก (2026-12-22) ยอดจะถูกจดเข้าเครื่องที่เลือก แล้วแผนรอบถัดไป
//   ให้ batch อยู่เครื่องนั้นต่อเอง (engine HYBRID ใช้เครื่องจากยอดจริง)
// pinnedMachine = เครื่องที่ PC ล็อกไว้ (orders.step_machines) — เลือกเครื่องอื่นได้แต่ต้องยืนยันซ้ำ
// ตอนแก้ยอดเดิม (editRecord) ไม่มีตัวเลือก — record เดิมคงเครื่องเดิม
const NumpadDialog = ({
  show, stepName, machine, machineOptions = [], pinnedMachine = null, cap, editRecord, onSubmit, onHide,
}) => {
  const options = machineOptions.includes(machine) || !machine ? machineOptions : [machine, ...machineOptions];
  const canChoose = !editRecord && options.length > 1;
  const [chosen, setChosen] = useState(machine);
  const [pinConfirm, setPinConfirm] = useState(false);
  const [okStr, setOkStr] = useState('0');
  const [ngStr, setNgStr] = useState('0');
  const [activeField, setActiveField] = useState('ok');
  const [ngMode, setNgMode] = useState('');
  const [forceClose, setForceClose] = useState(false);
  const [closeReason, setCloseReason] = useState('');
  const [alertMsg, setAlertMsg] = useState('');

  useEffect(() => {
    if (!show) return;
    setOkStr(String(editRecord?.qtyOK ?? 0));
    setNgStr(String(editRecord?.qtyNG ?? 0));
    setNgMode(editRecord?.modeNG && editRecord.modeNG !== '-' ? editRecord.modeNG : '');
    setActiveField('ok');
    setForceClose(false);
    setCloseReason('');
    setAlertMsg('');
    setChosen(machine);
    setPinConfirm(false);
  }, [show, editRecord, machine]);

  const onKeyPress = (k) => {
    const [val, setVal] = activeField === 'ok' ? [okStr, setOkStr] : [ngStr, setNgStr];
    if (k === 'C') setVal('0');
    else if (k === 'DEL') setVal(val.length > 1 ? val.slice(0, -1) : '0');
    else setVal(val === '0' ? k : val + k);
  };

  const handleSave = () => {
    const ok = parseInt(okStr, 10) || 0;
    const ng = parseInt(ngStr, 10) || 0;
    // validation 4 ข้อ ลำดับตามเดิม (dart L2232-2278)
    if (ok === 0 && ng === 0 && !forceClose) {
      setAlertMsg(
        'กรุณาระบุจำนวน QTY OK หรือ QTY NG อย่างน้อย 1 ช่องครับ\n(หรือติ๊กบังคับจบงานถ้าของหมดแล้ว)'
      );
      return;
    }
    if (ng > 0 && !ngMode) {
      setAlertMsg("มีงานเสีย (NG) กรุณาเลือก 'สาเหตุ NG' ด้วยครับ!");
      return;
    }
    if (ok + ng > cap) {
      setAlertMsg(`จำนวนรวมเกินกว่าที่ทำได้!\nคุณสามารถใส่ได้สูงสุดแค่ ${cap} ชิ้น`);
      return;
    }
    if (forceClose && !closeReason) {
      setAlertMsg("กรุณาระบุ 'เหตุผลที่ยอดไม่ครบ' ด้วยครับ!");
      return;
    }
    // PC ล็อกเครื่องไว้แต่หน้างานเลือกเครื่องอื่น — ถามซ้ำก่อน
    if (canChoose && pinnedMachine && chosen !== pinnedMachine && !pinConfirm) {
      setPinConfirm(true);
      return;
    }
    setPinConfirm(false);
    onSubmit(ok, ng, ng > 0 ? ngMode : null, forceClose, closeReason, canChoose ? chosen : machine);
  };

  const fieldStyle = (field, color) => ({
    border: `2px solid ${activeField === field ? color : 'var(--mse-border)'}`,
    borderRadius: 8,
    padding: '8px 12px',
    cursor: 'pointer',
    fontSize: '1.4rem',
    fontWeight: 'bold',
    color,
    textAlign: 'center',
    backgroundColor: activeField === field ? `color-mix(in srgb, ${color} 10%, var(--mc-surface))` : 'var(--mc-surface)',
  });

  return (
    <Modal show={show} onHide={onHide} backdrop="static" keyboard={false} centered>
      <Modal.Header>
        <Modal.Title style={{ fontSize: '1.05rem' }}>
          บันทึกยอดผลิต: {stepName} ({canChoose ? chosen : machine})
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {canChoose && (
          <div className="border rounded p-2 mb-3">
            <div className="small fw-bold mb-1">
              <i className="bi bi-cpu me-1" aria-hidden="true" />
              แผนให้รันที่ <span className="text-mse">{machine}</span> — รันที่เครื่องนี้ไหม?
              {pinnedMachine && (
                <span className="badge bg-secondary ms-2">
                  <i className="bi bi-pin-angle-fill me-1" aria-hidden="true" />
                  PC ล็อกไว้ที่ {pinnedMachine}
                </span>
              )}
            </div>
            <div className="d-flex flex-wrap gap-2" role="group" aria-label="เครื่องที่รันจริง">
              {options.map((m) => (
                <Button
                  key={m}
                  className="touch-target"
                  variant={chosen === m ? 'primary' : 'outline-primary'}
                  aria-pressed={chosen === m}
                  onClick={() => setChosen(m)}
                >
                  {m}
                  {m === machine && <span className="small ms-1">(แผน)</span>}
                </Button>
              ))}
            </div>
            {chosen !== machine && (
              <div className="small text-danger mt-1">
                ยอดจะถูกบันทึกที่ {chosen} และแผนรอบถัดไปจะให้ batch นี้อยู่ที่ {chosen} ต่อ
              </div>
            )}
          </div>
        )}

        <Alert variant="warning" className="py-2 small">
          <i className="bi bi-exclamation-triangle-fill me-1" aria-hidden="true" />
          ยอดที่บันทึกได้สูงสุดครั้งนี้: {cap} ชิ้น
        </Alert>

        <div className="d-flex gap-3 mb-3">
          <div className="flex-fill" onClick={() => setActiveField('ok')}>
            <div className="small fw-bold" style={{ color: 'var(--mse-ok)' }}>
              QTY OK
            </div>
            <div style={fieldStyle('ok', 'var(--mse-ok)')}>{okStr}</div>
          </div>
          <div className="flex-fill" onClick={() => setActiveField('ng')}>
            <div className="small fw-bold" style={{ color: 'var(--mse-ng)' }}>
              QTY NG
            </div>
            <div style={fieldStyle('ng', 'var(--mse-ng)')}>{ngStr}</div>
          </div>
        </div>

        {(activeField === 'ng' || (parseInt(ngStr, 10) || 0) > 0) && (
          <Form.Group className="mb-3">
            <Form.Label className="small fw-bold">สาเหตุ NG</Form.Label>
            <Form.Select value={ngMode} onChange={(e) => setNgMode(e.target.value)}>
              <option value="">-- เลือกสาเหตุ --</option>
              {NG_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Form.Select>
          </Form.Group>
        )}

        <div className="border rounded p-2 mb-3">
          <Form.Check
            type="checkbox"
            id="force-close-check"
            label="ชิ้นงานหมดตะกร้า (บังคับจบงาน)"
            checked={forceClose}
            onChange={(e) => setForceClose(e.target.checked)}
          />
          <div className="small text-muted ms-4">ติ๊กเมื่อของหมดแล้ว แต่ยอดรวมไม่ถึงแผน</div>
          {forceClose && (
            <Form.Group className="mt-2">
              <Form.Label className="small fw-bold">เหตุผลที่ยอดไม่ครบ</Form.Label>
              <Form.Select value={closeReason} onChange={(e) => setCloseReason(e.target.value)}>
                <option value="">-- เลือกเหตุผล --</option>
                {CLOSE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Form.Select>
            </Form.Group>
          )}
        </div>

        <div className="d-grid gap-2" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
          {KEYS.map((k) => (
            <Button
              key={k}
              variant={k === 'C' || k === 'DEL' ? 'outline-secondary' : 'outline-dark'}
              style={{ height: 52, fontSize: '1.2rem', fontWeight: 'bold' }}
              onClick={() => onKeyPress(k)}
            >
              {k}
            </Button>
          ))}
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={onHide}>
          ยกเลิก
        </Button>
        <Button variant="success" onClick={handleSave}>
          บันทึกข้อมูล
        </Button>
      </Modal.Footer>

      {/* ยืนยันซ้ำเมื่อเลือกเครื่องที่ไม่ใช่เครื่องที่ PC ล็อกไว้ */}
      <Modal show={pinConfirm} onHide={() => setPinConfirm(false)} centered backdrop="static">
        <Modal.Header>
          <Modal.Title style={{ fontSize: '1rem' }}>เครื่องไม่ตรงกับที่ PC ล็อกไว้</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          PC ล็อก step นี้ไว้ที่ <strong>{pinnedMachine}</strong> แต่คุณเลือก <strong>{chosen}</strong>
          {' '}— ยืนยันว่ารันที่ {chosen} จริง?
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setPinConfirm(false)}>กลับไปแก้</Button>
          <Button variant="danger" onClick={handleSave}>ยืนยัน บันทึกที่ {chosen}</Button>
        </Modal.Footer>
      </Modal>

      {/* AlertDialog "แจ้งเตือน" ซ้อนบน numpad (ตามเดิม) */}
      <Modal show={!!alertMsg} onHide={() => setAlertMsg('')} centered backdrop="static">
        <Modal.Header>
          <Modal.Title style={{ fontSize: '1rem' }}>แจ้งเตือน</Modal.Title>
        </Modal.Header>
        <Modal.Body style={{ whiteSpace: 'pre-line' }}>{alertMsg}</Modal.Body>
        <Modal.Footer>
          <Button variant="primary" onClick={() => setAlertMsg('')}>
            ตกลง
          </Button>
        </Modal.Footer>
      </Modal>
    </Modal>
  );
};

export default NumpadDialog;
