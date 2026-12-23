import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import CtReviewPage from '../CtReviewPage';
import { apiCall, getCurrentUser } from '../../../api/client';

jest.mock('../../../api/client', () => ({ apiCall: jest.fn(), getCurrentUser: jest.fn() }));

const ROWS = [
  { id: 1, model: 'A-1', flow_index: 0, step_index: 0, alternative_index: 0, machine: 'CM1', step_name: '1ST', cycle_time: 10, setup_time: 90, handling_time: 5, is_day_unit: false, is_active: true },
  { id: 2, model: 'B-2', flow_index: 0, step_index: 1, alternative_index: 0, machine: 'WASH', step_name: 'WASH', cycle_time: 1, setup_time: 0, handling_time: 0, is_day_unit: true, is_active: true },
];

beforeEach(() => {
  apiCall.mockReset();
  apiCall.mockImplementation((url, opts) =>
    Promise.resolve(opts?.method === 'PUT' ? { message: 'ok' } : { has_handling: true, rows: ROWS }));
});

test('PLANNER edits a CT, bulk-sets another, and saves only the edited rows', async () => {
  getCurrentUser.mockReturnValue({ role: 'PLANNER' });
  render(<CtReviewPage />);
  await screen.findByText('A-1');
  expect(screen.getByText('วัน')).toBeInTheDocument();
  // day-unit row has no handling input
  expect(screen.queryByLabelText('หยิบจับ B-2 WASH')).toBeNull();

  fireEvent.change(screen.getByLabelText('CT A-1 CM1'), { target: { value: '4' } });
  fireEvent.click(screen.getByLabelText('เลือก B-2 WASH'));
  fireEvent.change(screen.getByLabelText('ตั้ง Setup ให้แถวที่เลือก'), { target: { value: '30' } });
  fireEvent.click(screen.getByText('ใช้กับแถวที่เลือก'));

  fireEvent.click(screen.getByText(/บันทึก \(2\)/));
  fireEvent.click(await screen.findByRole('button', { name: 'บันทึก' }));
  await waitFor(() => expect(apiCall).toHaveBeenCalledWith('/routing_review/times', expect.objectContaining({ method: 'PUT' })));
  const body = JSON.parse(apiCall.mock.calls.find((c) => c[1]?.method === 'PUT')[1].body);
  expect(body).toEqual({ rows: [{ id: 1, cycle_time: 4 }, { id: 2, setup_time: 30 }] });
});

test('MFG sees values read-only', async () => {
  getCurrentUser.mockReturnValue({ role: 'MFG' });
  render(<CtReviewPage />);
  await screen.findByText('A-1');
  expect(screen.queryByLabelText('CT A-1 CM1')).toBeNull();
  expect(screen.queryByText(/บันทึก/)).toBeNull();
});
