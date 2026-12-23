import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import MachineMasterPage from '../MachineMasterPage';
import { apiCall, getCurrentUser } from '../../../api/client';

jest.mock('../../../api/client', () => ({ apiCall: jest.fn(), getCurrentUser: jest.fn() }));

const ROWS = [
  { machine: 'MC9', registered: true, unit: 'MINUTE', unit_source: 'master', keyword_unit: 'MINUTE', in_routing: true, routing_rows: 9, model_count: 5, calendar_last_date: '2026-12-31', calendar_days_ahead: 9, needs_calendar: false },
  { machine: 'SG1', registered: false, unit: 'MINUTE', unit_source: 'keyword', keyword_unit: 'MINUTE', in_routing: true, routing_rows: 1, model_count: 1, calendar_days_ahead: 0, needs_calendar: true },
];
const render_ = () => render(<MemoryRouter><MachineMasterPage /></MemoryRouter>);

beforeEach(() => {
  apiCall.mockReset();
  getCurrentUser.mockReturnValue({ role: 'PLANNER' });
  apiCall.mockImplementation((url) => Promise.resolve(url === '/machine-master' ? { has_table: true, rows: ROWS } : { message: 'ok' }));
});

test('shows missing-calendar warning and changes unit only after confirm', async () => {
  render_();
  expect(await screen.findByText(/ไม่มีวันทำงานในปฏิทิน/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('หน่วยของ MC9'), { target: { value: 'DAY' } });
  expect(screen.getByText(/CT ไม่ถูกแปลงให้/)).toBeInTheDocument();
  expect(apiCall).not.toHaveBeenCalledWith('/machine-master', expect.objectContaining({ method: 'PUT' }));
  fireEvent.click(screen.getByRole('button', { name: 'เปลี่ยนหน่วย' }));
  await waitFor(() => {
    const put = apiCall.mock.calls.find((c) => c[1]?.method === 'PUT');
    expect(JSON.parse(put[1].body)).toMatchObject({ machine: 'MC9', unit: 'DAY' });
  });
});

test('register-all button counts unregistered machines', async () => {
  render_();
  expect(await screen.findByRole('button', { name: /ลงทะเบียนทั้งหมดตามค่าปัจจุบัน \(1\)/ })).toBeInTheDocument();
});

test('MFG is read-only; no table shows db:apply hint', async () => {
  getCurrentUser.mockReturnValue({ role: 'MFG' });
  apiCall.mockResolvedValue({ has_table: false, rows: ROWS });
  render_();
  expect(await screen.findByText(/npm run db:apply/)).toBeInTheDocument();
  expect(screen.queryByLabelText('หน่วยของ MC9')).toBeNull();
  expect(screen.queryByRole('button', { name: /ลงทะเบียน/ })).toBeNull();
});

test('registering with a unit different from the current one needs the CT confirm', async () => {
  render_();
  fireEvent.click(await screen.findByRole('button', { name: 'ลงทะเบียน' }));
  fireEvent.change(screen.getByLabelText('หน่วยที่จะลงทะเบียน'), { target: { value: 'DAY' } });
  fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
  expect(await screen.findByText(/CT ไม่ถูกแปลงให้/)).toBeInTheDocument();
  expect(apiCall.mock.calls.find((c) => c[1]?.method === 'PUT')).toBeUndefined();
  const btns = screen.getAllByRole('button', { name: 'ลงทะเบียน' });
  fireEvent.click(btns[btns.length - 1]); // ปุ่มยืนยันใน modal
  await waitFor(() => {
    const put = apiCall.mock.calls.find((c) => c[1]?.method === 'PUT');
    expect(JSON.parse(put[1].body)).toMatchObject({ machine: 'SG1', unit: 'DAY' });
  });
});
