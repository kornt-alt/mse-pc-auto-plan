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
