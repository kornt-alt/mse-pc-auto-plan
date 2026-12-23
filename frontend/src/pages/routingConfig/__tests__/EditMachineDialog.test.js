import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { EditMachineDialog } from '../RoutingDialogs';
import { apiCall } from '../../../api/client';

jest.mock('../../../api/client', () => ({ apiCall: jest.fn() }));

const ROW = { id: 7, flow_index: 0, step_index: 1, alternative_index: 0, machine: 'MC9', cycle_time: 4.5, handling_time: 0.5, setup_time: 90, jig_id: 'J1' };

test('times are read-only here but sent back unchanged', async () => {
  apiCall.mockResolvedValue({});
  const onSaved = jest.fn();
  render(<EditMachineDialog show row={ROW} machines={['MC9', 'MC10']} jigs={[]} onHide={() => {}} onSaved={onSaved} onError={() => {}} />);
  expect(screen.getByTestId('machine-times-readonly')).toHaveTextContent('4.5');
  expect(screen.queryByLabelText(/เวลาต่อชิ้น/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /บันทึก/ }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(JSON.parse(apiCall.mock.calls[0][1].body)).toMatchObject({ cycle_time: 4.5, handling_time: 0.5, setup_time: 90, machine: 'MC9' });
});
