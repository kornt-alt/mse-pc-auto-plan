import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import NumpadDialog from '../NumpadDialog';

const setup = (props = {}) => {
  const onSubmit = jest.fn();
  render(
    <NumpadDialog show stepName="FIN" machine="MC9" cap={100} editRecord={null}
      onSubmit={onSubmit} onHide={() => {}} {...props} />
  );
  fireEvent.click(screen.getByRole('button', { name: '5' }));
  return onSubmit;
};
const save = () => fireEvent.click(screen.getByRole('button', { name: 'บันทึกข้อมูล' }));

test('several machines: shows the plan machine and submits the one picked', () => {
  const onSubmit = setup({ machineOptions: ['MC9', 'MC10', 'MC8'] });
  expect(screen.getByText(/แผนให้รันที่/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'MC10' }));
  save();
  expect(onSubmit).toHaveBeenCalledWith(5, 0, null, false, '', 'MC10');
});

test('default pick is the plan machine', () => {
  const onSubmit = setup({ machineOptions: ['MC9', 'MC10'] });
  save();
  expect(onSubmit).toHaveBeenCalledWith(5, 0, null, false, '', 'MC9');
});

test('single machine: no choice shown, plan machine sent', () => {
  const onSubmit = setup({ machineOptions: ['MC9'] });
  expect(screen.queryByText(/แผนให้รันที่/)).toBeNull();
  save();
  expect(onSubmit).toHaveBeenCalledWith(5, 0, null, false, '', 'MC9');
});

test('picking a machine other than the PC pin needs a second confirm', () => {
  const onSubmit = setup({ machineOptions: ['MC9', 'MC10'], pinnedMachine: 'MC9' });
  expect(screen.getByText(/PC ล็อกไว้ที่ MC9/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'MC10' }));
  save();
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /ยืนยัน บันทึกที่ MC10/ }));
  expect(onSubmit).toHaveBeenCalledWith(5, 0, null, false, '', 'MC10');
});

test('editing an old record: no machine choice', () => {
  setup({ machineOptions: ['MC9', 'MC10'], editRecord: { qtyOK: 1, qtyNG: 0, modeNG: '-' } });
  expect(screen.queryByText(/แผนให้รันที่/)).toBeNull();
});
