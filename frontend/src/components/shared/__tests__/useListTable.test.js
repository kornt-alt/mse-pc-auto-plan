import { renderHook, act } from '@testing-library/react';
import useListTable, { ALL_ROWS, searchRows, usePager } from '../useListTable';

const COLS = { name: { get: (r) => r.name } };
const search = (r) => [r.name, r.dept];
const ROWS = Array.from({ length: 120 }, (_, i) => ({ name: `U${i}`, dept: i % 2 ? 'MSE' : null }));

test('search: ทุกคำต้องเจอ ไม่สนตัวพิมพ์ ค่าว่างไม่ระเบิด', () => {
  expect(searchRows(ROWS, '', search)).toBe(ROWS);
  expect(searchRows(ROWS, 'u11 mse', search).map((r) => r.name)).toEqual(['U11', 'U111', 'U113', 'U115', 'U117', 'U119']);
  expect(searchRows([{ name: 'สมชาย' }], 'สม', search)).toHaveLength(1);
});

test('ค้นหาแล้วกลับหน้า 1 และตัวเลขแบ่งหน้าตรงกับชุดที่กรอง', () => {
  const { result } = renderHook(() => useListTable(ROWS, COLS, { search }));
  expect(result.current.rows).toHaveLength(50);
  act(() => result.current.pager.onPageChange(3));
  expect(result.current.pager).toMatchObject({ page: 3, from: 101, to: 120, total: 120 });
  act(() => result.current.setQ('mse'));
  expect(result.current.pager).toMatchObject({ page: 1, from: 1, to: 50, filteredCount: 60, total: 120 });
  expect(result.current.filtering).toBe(true);
  act(() => result.current.clearAll());
  expect(result.current.filtering).toBe(false);
});

test('แถวหดจนหน้าปัจจุบันหายไป → อยู่หน้าสุดท้ายที่มีจริง · ALL_ROWS = ไม่แบ่งหน้า', () => {
  const { result, rerender } = renderHook(({ rows }) => usePager(rows, 'same', 50), { initialProps: { rows: ROWS } });
  act(() => result.current.pager.onPageChange(3));
  rerender({ rows: ROWS.slice(0, 60) });
  expect(result.current.pager.page).toBe(2);
  act(() => result.current.pager.onPageSizeChange(ALL_ROWS));
  expect(result.current.rows).toHaveLength(60);
  expect(result.current.pager).toMatchObject({ pageCount: 1, from: 1, to: 60 });
});
