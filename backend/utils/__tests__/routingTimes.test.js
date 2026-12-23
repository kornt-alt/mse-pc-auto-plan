const test = require('node:test');
const assert = require('node:assert');
const { MAX_ROWS, parseTimeEdits } = require('../routingTimes');

test('accepts only the time fields that were sent (others untouched, not zeroed)', () => {
  const r = parseTimeEdits({ rows: [{ id: 5, cycle_time: '4.5' }, { id: 6, setup_time: 0, handling_time: 2 }] });
  assert.strictEqual(r.error, null);
  assert.deepStrictEqual(r.rows, [{ id: 5, cycle_time: 4.5 }, { id: 6, setup_time: 0, handling_time: 2 }]);
});

test('ignores fields other than times (machine/jig/is_active belong to bulk_edit)', () => {
  const r = parseTimeEdits({ rows: [{ id: 1, cycle_time: 3, machine: 'NL9', is_active: false, jig_ids: ['J'] }] });
  assert.deepStrictEqual(r.rows, [{ id: 1, cycle_time: 3 }]);
});

test('rejects negative, blank, null and non-numeric times', () => {
  for (const bad of [-1, '', null, 'abc', Infinity]) {
    const r = parseTimeEdits({ rows: [{ id: 1, cycle_time: bad }] });
    assert.match(r.error, /ตัวเลขตั้งแต่ 0/, String(bad));
    assert.deepStrictEqual(r.rows, []);
  }
});

test('rejects bad ids, duplicates, empty rows and rows with nothing to change', () => {
  assert.match(parseTimeEdits({ rows: [{ id: 0, cycle_time: 1 }] }).error, /id/);
  assert.match(parseTimeEdits({ rows: [{ id: 'x', cycle_time: 1 }] }).error, /id/);
  assert.match(parseTimeEdits({ rows: [{ id: 2, cycle_time: 1 }, { id: 2, setup_time: 1 }] }).error, /ซ้ำ/);
  assert.match(parseTimeEdits({ rows: [] }).error, /ไม่มีรายการ/);
  assert.match(parseTimeEdits({}).error, /ไม่มีรายการ/);
  assert.match(parseTimeEdits(null).error, /ไม่มีรายการ/);
  assert.match(parseTimeEdits({ rows: [{ id: 3 }] }).error, /ไม่มีช่องเวลา/);
});

test('caps the batch size', () => {
  const rows = Array.from({ length: MAX_ROWS + 1 }, (_, i) => ({ id: i + 1, cycle_time: 1 }));
  assert.match(parseTimeEdits({ rows }).error, new RegExp(String(MAX_ROWS)));
  assert.strictEqual(parseTimeEdits({ rows: rows.slice(0, MAX_ROWS) }).error, null);
});
