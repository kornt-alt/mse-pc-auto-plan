import { sortRows, applyFilters, distinctValues, textOf } from '../dataTable';

const COLS = {
  code: { get: (r) => r.code },
  qty: { get: (r) => r.qty },
  unit: { get: (r) => r.unit },
  name: { get: (r) => r.name, text: (r) => (r.name || '').toUpperCase() },
};
const ROWS = [
  { code: 'IT10', qty: 5, unit: 'PCS', name: 'ข' },
  { code: 'IT2', qty: null, unit: 'BOX', name: 'ก' },
  { code: 'IT1', qty: 20, unit: 'PCS', name: '' },
  { code: '', qty: 5, unit: '', name: 'ค' },
];

test('sort numeric-in-text ascending/descending, empty always last', () => {
  expect(sortRows(ROWS, COLS.code.get, 1).map((r) => r.code)).toEqual(['IT1', 'IT2', 'IT10', '']);
  expect(sortRows(ROWS, COLS.code.get, -1).map((r) => r.code)).toEqual(['IT10', 'IT2', 'IT1', '']);
});

test('sort numbers, stable on ties, null last', () => {
  expect(sortRows(ROWS, COLS.qty.get, 1).map((r) => r.code)).toEqual(['IT10', '', 'IT1', 'IT2']);
  expect(sortRows(ROWS, COLS.qty.get, -1).map((r) => r.code)).toEqual(['IT1', 'IT10', '', 'IT2']);
});

test('sort Thai text', () => {
  expect(sortRows(ROWS, COLS.name.get, 1).map((r) => r.name)).toEqual(['ก', 'ข', 'ค', '']);
});

test('no sort returns same array', () => {
  expect(sortRows(ROWS, null, 0)).toBe(ROWS);
});

test('distinct values with counts, numbers ordered numerically, empty last', () => {
  expect(distinctValues(ROWS, COLS.unit)).toEqual([
    { value: 'BOX', count: 1 }, { value: 'PCS', count: 2 }, { value: '', count: 1 },
  ]);
  expect(distinctValues(ROWS, COLS.qty).map((d) => d.value)).toEqual(['5', '20', '']);
});

test('text() overrides filter text', () => {
  expect(textOf(COLS.name, { name: 'abc' })).toBe('ABC');
});

test('filters AND across columns; skipKey gives cascading options', () => {
  const filters = { unit: new Set(['PCS']), qty: new Set(['5']) };
  expect(applyFilters(ROWS, filters, COLS).map((r) => r.code)).toEqual(['IT10']);
  // ตัวเลือกของคอลัมน์ qty คิดจากแถวที่ผ่านตัวกรอง unit เท่านั้น
  const forQty = distinctValues(applyFilters(ROWS, filters, COLS, 'qty'), COLS.qty).map((d) => d.value);
  expect(forQty).toEqual(['5', '20']);
});

test('empty value filter matches blank cells', () => {
  expect(applyFilters(ROWS, { unit: new Set(['']) }, COLS).map((r) => r.code)).toEqual(['']);
});
