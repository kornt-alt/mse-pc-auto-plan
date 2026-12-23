import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import OrderFormDialog from '../OrderFormDialog';
import { apiCall } from '../../../api/client';

jest.mock('../../../api/client', () => ({ apiCall: jest.fn() }));

const STEPS = [
  { flow_index: 0, step_index: 0, step_name: 'CUT', alternatives: [{ machine: 'NL1' }], previous_machines: [] },
  { flow_index: 0, step_index: 1, step_name: 'FIN', alternatives: [{ machine: 'MC9' }, { machine: 'MC10' }], previous_machines: [] },
];
const ORDER = {
  batch: 'B1', model: 'M1', qty: 10, due_date: '2026-12-31', priority: 1, plan_mode: 'NEW',
  planning_mode: 'forward', wip_flow_index: 0, wip_start_step_index: 0, flow_locked: 0,
  step_machines: '{"FIN":"MC10"}',
};

beforeEach(() => {
  apiCall.mockReset();
  apiCall.mockImplementation((url) =>
    Promise.resolve(url.startsWith('/orders/model-info') ? { found: true, steps: STEPS } : {}));
});

test('order without WIP: loads saved pin, can change it, and saves step_machines', async () => {
  const onSaved = jest.fn();
  render(<OrderFormDialog show order={ORDER} onHide={() => {}} onSaved={onSaved} onError={() => {}} maxPriority={1} />);
  const select = await screen.findByLabelText('เครื่องของขั้นตอน FIN');
  await waitFor(() => expect(select).toHaveValue('MC10'));
  // single-machine step is not offered
  expect(screen.queryByLabelText('เครื่องของขั้นตอน CUT')).toBeNull();
  fireEvent.change(select, { target: { value: 'MC9' } });
  fireEvent.click(screen.getByRole('button', { name: /บันทึก/ }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const put = apiCall.mock.calls.find((c) => c[1]?.method === 'PUT');
  expect(JSON.parse(put[1].body).step_machines).toEqual({ FIN: 'MC9' });
  expect(JSON.parse(put[1].body).flow_locked).toBe(0);
});
