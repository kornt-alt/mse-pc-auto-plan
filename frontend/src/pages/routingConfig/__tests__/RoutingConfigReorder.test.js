import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { apiCall } from '../../../api/client';
import RoutingConfigPage from '../RoutingConfigPage';

jest.mock('../../../api/client', () => ({ apiCall: jest.fn() }));

const routing = ['CUT', 'WASH', 'OQC'].map((step_name, i) => ({ id: i + 1, flow_index: 0, step_index: i, step_name }));
const machine = routing.map((r) => ({ id: r.id + 10, flow_index: 0, step_index: r.step_index, alternative_index: 0, machine: `M${r.id}` }));

const open = async (changes) => {
  localStorage.setItem('user', JSON.stringify({ role: 'PLANNER' }));
  apiCall.mockImplementation(async (url) => {
    if (url.startsWith('/routing_machine_config')) return { routing, machine, wip_refs: 1 };
    if (url === '/routing_config/reorder') return { message: 'ok', wip_changes: changes };
    return [];
  });
  render(<MemoryRouter><RoutingConfigPage /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('ค้นหา Model'), { target: { value: 'KT1' } });
  fireEvent.keyDown(screen.getByLabelText('ค้นหา Model'), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('button', { name: /จัดการลำดับ/ }));
};
const sent = () => apiCall.mock.calls.filter(([u]) => u === '/routing_config/reorder').map(([, o]) => JSON.parse(o.body));

test('จัดหลายครั้งไม่ยิง API · บันทึก = ตรวจก่อน แสดงใบที่กระทบ แล้วจึงเขียน', async () => {
  await open([{ batch: '5001', from_step: 'WASH', to_step: 'OQC', redo: ['CUT'] }]);
  fireEvent.click(screen.getByLabelText('เลื่อนขั้นตอน OQC ขึ้น'));
  fireEvent.click(screen.getByLabelText('เลื่อนขั้นตอน OQC ขึ้น'));
  expect(sent()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกลำดับ' }));
  expect(await screen.findByText(/5001: WASH → OQC/)).toBeInTheDocument();
  expect(screen.getByText(/แผนจะวางขั้นนั้นซ้ำ/)).toBeInTheDocument();
  expect(sent().map((b) => b.dry_run)).toEqual([true]);
  expect(sent()[0].flows[0].steps.map((s) => s.step_name)).toEqual(['OQC', 'CUT', 'WASH']);
  fireEvent.click(screen.getAllByRole('button', { name: 'บันทึกลำดับ', hidden: true }).pop());
  await waitFor(() => expect(sent().map((b) => b.dry_run)).toEqual([true, false]));
});

test('ออกจากโหมดทั้งที่ยังไม่บันทึก → ถามก่อน', async () => {
  await open([]);
  fireEvent.click(screen.getByLabelText('เลื่อนขั้นตอน CUT ลง'));
  fireEvent.click(screen.getByRole('button', { name: 'แก้ค่า' }));
  expect(await screen.findByText('ยังไม่ได้บันทึกลำดับ')).toBeInTheDocument();
  expect(sent()).toHaveLength(0);
});
