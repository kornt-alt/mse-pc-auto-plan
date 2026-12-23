import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ImportPreviewSummary } from '../ImportPage';

jest.mock('../../../api/client', () => ({ apiCall: jest.fn(), getCurrentUser: jest.fn() }));

test('machines preview lists machines not yet in the registry', () => {
  render(<ImportPreviewSummary preview={{ mode: 'replace', total: 2, to_insert: 2, delete_existing: 1, unregistered_machines: ['NEW1', 'NEW2'] }} />);
  expect(screen.getByText(/ยังไม่อยู่ในทะเบียนเครื่องจักร 2 เครื่อง/)).toBeInTheDocument();
  expect(screen.getByText('NEW1, NEW2')).toBeInTheDocument();
});

test('no warning when the key is absent', () => {
  render(<ImportPreviewSummary preview={{ mode: 'replace', total: 2, to_insert: 2 }} />);
  expect(screen.queryByText(/ทะเบียนเครื่องจักร/)).toBeNull();
});

const NONE = { count: 0, names: [] };
const overwrite = (o) => ({ rows_changed: 0, models_changed: 0, by_field: {}, samples: [], removed: NONE, reenabled: NONE, models_lost: NONE, ...o });

test('warns which values in the system the file will overwrite', () => {
  render(<ImportPreviewSummary preview={{ mode: 'replace_models', overwrite: overwrite({
    rows_changed: 12, models_changed: 3, by_field: { cycle_time: 12 },
    samples: [{ name: 'KT1 · MC9', changes: [{ field: 'cycle_time', from: 4.5, to: 10 }] }],
    reenabled: { count: 1, names: ['KT1 · MC8'] },
    models_lost: { count: 2, names: ['KT2', 'KT3'] },
  }) }} />);
  expect(screen.getByText(/ค่าเปลี่ยน 12 แถว ใน 3 รุ่น/)).toHaveTextContent('CT 12');
  expect(screen.getByText(/CT 4.5 → 10/)).toBeInTheDocument();
  expect(screen.getByText(/และอีก 11 แถว/)).toBeInTheDocument();
  expect(screen.getByText(/กลับมาเปิด 1 แถว/)).toBeInTheDocument();
  expect(screen.getByText(/จะหายไป 2 รุ่น/)).toBeInTheDocument();
});

test('no overwrite warning when the file matches the system', () => {
  render(<ImportPreviewSummary preview={{ mode: 'replace_models', overwrite: overwrite({}) }} />);
  expect(screen.queryByText(/จะทับข้อมูล/)).toBeNull();
});
