import {
  filterRows, setEdit, applyBulk, findProblems, buildPayload, editSummary, valueOf,
} from '../ctReview';

const ROWS = [
  { id: 1, model: 'A-1', machine: 'CM1', step_name: '1ST', cycle_time: 10, setup_time: 90, handling_time: 5, is_day_unit: false, is_active: true },
  { id: 2, model: 'A-1', machine: 'NL9', step_name: '2ND', cycle_time: 4.5, setup_time: 90, handling_time: 5, is_day_unit: false, is_active: false },
  { id: 3, model: 'B-2', machine: 'WASH', step_name: 'WASH', cycle_time: 10, setup_time: 0, handling_time: 0, is_day_unit: true, is_active: true },
  { id: 4, model: 'B-2', machine: 'CM1', step_name: '1ST', cycle_time: 3, setup_time: 90, handling_time: 5, is_day_unit: false, is_active: true },
];
const ids = (rows) => rows.map((r) => r.id);

test('filters by machine (case-insensitive), step, model, default CT, unit and active', () => {
  expect(ids(filterRows(ROWS, { machines: ['cm1'] }))).toEqual([1, 4]);
  expect(ids(filterRows(ROWS, { step: '1st', model: 'b-' }))).toEqual([4]);
  expect(ids(filterRows(ROWS, { onlyDefaultCt: true }))).toEqual([1, 3]);
  expect(ids(filterRows(ROWS, { onlyDefaultCt: true, onlyMinuteUnit: true }))).toEqual([1]);
  expect(ids(filterRows(ROWS, { hideInactive: true }))).toEqual([1, 3, 4]);
  expect(ids(filterRows(ROWS, {}))).toEqual([1, 2, 3, 4]);
});

test('typing the original value back clears the edit', () => {
  let e = setEdit({}, ROWS[0], 'cycle_time', '7');
  expect(e).toEqual({ 1: { cycle_time: '7' } });
  expect(valueOf(e, ROWS[0], 'cycle_time')).toBe('7');
  e = setEdit(e, ROWS[0], 'cycle_time', '10');
  expect(e).toEqual({});
});

test('bulk apply touches only non-blank fields and only the given rows', () => {
  const e = applyBulk({}, [ROWS[0], ROWS[3]], { cycle_time: '6', setup_time: '', handling_time: '' });
  expect(e).toEqual({ 1: { cycle_time: '6' }, 4: { cycle_time: '6' } });
});

test('problems flag blank/negative/non-numeric; payload converts to numbers', () => {
  const e = { 1: { cycle_time: '-1' }, 2: { setup_time: '' }, 4: { handling_time: '2.5' } };
  expect(Object.keys(findProblems(e))).toEqual(['1', '2']);
  expect(buildPayload({ 4: { handling_time: '2.5', cycle_time: '0' } }))
    .toEqual({ rows: [{ id: 4, handling_time: 2.5, cycle_time: 0 }] });
});

test('summary counts rows and distinct models', () => {
  expect(editSummary({ 1: { cycle_time: '1' }, 2: { cycle_time: '1' }, 4: { cycle_time: '1' } }, ROWS))
    .toEqual({ rowCount: 3, modelCount: 2 });
});
