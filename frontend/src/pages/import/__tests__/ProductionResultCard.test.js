import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { apiCall } from '../../../api/client';
import { fetchHanaOrders } from '../../../utils/hanaApi';
import ProductionResultCard from '../ProductionResultCard';

jest.mock('../../../api/client', () => ({ apiCall: jest.fn() }));
jest.mock('../../../utils/hanaApi', () => ({
  fetchHanaOrders: jest.fn(),
  hanaConfigStatus: () => ({ ok: true, missing: [] }),
  HANA_DEFAULT_PLANT: 'LB69',
}));
jest.mock('../../../utils/xlsxExport', () => ({ exportWorkbook: jest.fn() }));
jest.mock('file-saver', () => ({ saveAs: jest.fn() }));

const summary = { file_rows: 10, imported_rows: 9, imported_pieces: 90, orders_new: 1, orders_existing: 0, closed: 1, wip_set: 1 };
const reply = (committed) => ({ ok: true, committed, summary, report: 'R', sheets: { closed: [], not_sap: [] } });

const start = () => {
  render(<ProductionResultCard busy={false} />);
  fireEvent.change(screen.getByLabelText('ไฟล์ Production Result'), { target: { files: [new File(['x'], 'a.xlsx')] } });
  fireEvent.click(screen.getByRole('button', { name: /ดึง SAP และตรวจสอบ/ }));
};

beforeEach(() => { apiCall.mockReset(); fetchHanaOrders.mockReset(); });

test('ดึง SAP → ตรวจสอบ → ยืนยันแล้วจึงบันทึก', async () => {
  fetchHanaOrders.mockResolvedValue([{ OrderNumber: '5000000001' }]);
  apiCall.mockImplementation(async (url, { body }) => (url.endsWith('/batches')
    ? { batches: ['5000000001'], other: [] } : reply(!body.get('dry_run'))));
  start();
  fireEvent.click(await screen.findByRole('button', { name: /บันทึกเข้าระบบ/ }));
  expect(fetchHanaOrders).toHaveBeenCalledWith({ plant: 'LB69', orderNoFrom: '5000000001', orderNoTo: '5000000001' });
  expect(apiCall).toHaveBeenCalledTimes(2); // ยังไม่บันทึกจนกว่าจะยืนยัน
  fireEvent.click(await screen.findByRole('button', { name: 'ยืนยันบันทึก' }));
  await screen.findByText(/บันทึกแล้ว/);
  const body = apiCall.mock.calls[2][1].body;
  expect(body.get('dry_run')).toBeNull();
  expect(JSON.parse(body.get('sap'))['5000000001'].status).toBe('ok');
  expect(screen.queryByRole('button', { name: /บันทึกเข้าระบบ/ })).toBeNull();
});

test('SAP เข้าไม่ได้เลย → บอกสาเหตุ ไม่ส่งไปตรวจ แต่ยังโหลดรายงานได้', async () => {
  fetchHanaOrders.mockRejectedValue(new Error('เชื่อมต่อ Hana API ไม่ได้'));
  apiCall.mockResolvedValue({ batches: ['5000000001'], other: [] });
  start();
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('เชื่อมต่อ Hana API ไม่ได้'));
  expect(apiCall).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /รายงาน/ })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /บันทึกเข้าระบบ/ })).toBeNull();
});
