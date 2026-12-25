import React, { useState, useEffect } from 'react';
import { Modal, Table, Button, Form, Spinner, Alert, InputGroup } from 'react-bootstrap';
import { apiCall } from '../../api/client';
import { FilterBar, useDataTable } from '../../components/table/useDataTable';
import { NoMatchRow } from '../../components/shared/useListTable';
import useScanInput from '../../components/shared/useScanInput';

const COLS = {
  batch: { get: (r) => r.batch },
  model: { get: (r) => r.model },
  qty_lot: { get: (r) => Number(r.qty_lot) || 0 },
  qty_fg: { get: (r) => Number(r.qty_fg) || 0 },
  due_date: { get: (r) => r.due_date },
  finish_date: { get: (r) => r.finish_date },
};
const ROW_CLASS = { RED: 'row-ng', YELLOW: 'row-warn' };

// ประวัติจ๊อบที่ปิดแล้ว Top 20 + ช่องสแกน barcode เปิด tracking
const HistoryDialog = ({ show, onHide, onOpenTracking }) => {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const dt = useDataTable(rows, COLS);

  // สแกน barcode: ครบ 10 ตัวอักษรเปิด tracking ทันที (ตามหน้าจอเดิม)
  const scan = useScanInput(10, (batch) => openTracking(batch));

  useEffect(() => {
    if (!show) return;
    setLoading(true);
    setError('');
    scan.reset();
    apiCall('/orders/history')
      .then(setRows)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);

  function openTracking(batch) {
    scan.reset();
    onOpenTracking(batch);
  }

  return (
    <Modal show={show} onHide={onHide} size="lg">
      <Modal.Header closeButton>
        <Modal.Title style={{ fontSize: '1.1rem' }}>
          <i className="bi bi-archive me-2" aria-hidden="true" />
          ประวัติการผลิต (Top 20 ล่าสุด)
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <InputGroup className="mb-3">
          <InputGroup.Text>
            <i className="bi bi-upc-scan" aria-hidden="true" />
          </InputGroup.Text>
          <Form.Control
            placeholder="สแกน Batch Barcode"
            value={scan.value}
            onChange={scan.onChange}
            onKeyDown={scan.onKeyDown}
            autoFocus
          />
        </InputGroup>

        {error && <Alert variant="danger">{error}</Alert>}
        {loading ? (
          <div className="text-center py-4">
            <Spinner animation="border" />
          </div>
        ) : (
          <>
          <FilterBar dt={dt} />
          <div className="mc-freeze" style={{ maxHeight: '50vh' }}>
            <Table bordered hover size="sm">
              <thead>
                <tr>
                  {dt.th('batch', 'Batch ID')}
                  {dt.th('model', 'Model')}
                  {dt.th('qty_lot', 'QtyLot')}
                  {dt.th('qty_fg', 'QtyFG')}
                  {dt.th('due_date', 'Due Date')}
                  {dt.th('finish_date', 'Finish Date')}
                </tr>
              </thead>
              <tbody>
                {rows.length > 0 && dt.rows.length === 0 && <NoMatchRow colSpan={6} onClear={dt.clear} />}
                {dt.rows.map((item) => (
                  <tr key={item.batch} className={ROW_CLASS[item.row_color]}>
                    <td>
                      <Button
                        variant="link"
                        size="sm"
                        className="p-0 fw-bold text-decoration-underline"
                        onClick={() => openTracking(item.batch)}
                      >
                        {item.batch}
                      </Button>
                    </td>
                    <td>{item.model}</td>
                    <td>{item.qty_lot}</td>
                    <td>{item.qty_fg}</td>
                    <td>{item.due_date}</td>
                    <td>{item.finish_date}</td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center text-muted">
                      ยังไม่มีประวัติ
                    </td>
                  </tr>
                )}
              </tbody>
            </Table>
          </div>
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onHide}>
          ปิด
        </Button>
      </Modal.Footer>
    </Modal>
  );
};

export default HistoryDialog;
