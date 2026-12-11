const test = require('node:test');
const assert = require('node:assert');
const { formatValue, buildExportDoc, parseArgs } = require('../../scripts/exportPlantData');
const { fromExportJson, jsonValue, DATA_TABLES } = require('../../scripts/loadDevData');

test('formatValue: dates read with getUTC* (driver puts Thai wall-clock in UTC fields)', () => {
  const dt = new Date(Date.UTC(2026, 6, 4, 11, 19, 1, 917));
  assert.strictEqual(formatValue(dt, 'datetime'), '2026-07-04 11:19:01.917');
  assert.strictEqual(formatValue(new Date(Date.UTC(2026, 11, 31)), 'date'), '2026-12-31');
  assert.strictEqual(formatValue(new Date(NaN), 'datetime'), null);
});

test('formatValue: keeps null, empty string, numbers, booleans and newlines', () => {
  assert.strictEqual(formatValue(null, 'nvarchar'), null);
  assert.strictEqual(formatValue('', 'nvarchar'), '');
  assert.strictEqual(formatValue(12.5, 'float'), 12.5);
  assert.strictEqual(formatValue(true, 'bit'), true);
  assert.strictEqual(formatValue('บรรทัด 1\nบรรทัด 2', 'nvarchar'), 'บรรทัด 1\nบรรทัด 2');
});

test('round trip: export doc → JSON text → loader rows → SQL values', () => {
  const columns = [
    { name: 'id', type: 'int' },
    { name: 'comments', type: 'nvarchar' },
    { name: 'is_active', type: 'bit' },
    { name: 'timestamp', type: 'datetime' },
    { name: 'note', type: 'nvarchar' },
  ];
  const records = [
    { id: 7, comments: 'ห้ามวาง\nกลับหัว, "ระวัง"', is_active: false, timestamp: new Date(Date.UTC(2026, 6, 4, 11, 19, 1)), note: '' },
    { id: 8, comments: null, is_active: true, timestamp: null, note: 'NULL' },
  ];
  const doc = JSON.parse(JSON.stringify(buildExportDoc('machine_config', columns, records, { exportedAt: 'x', source: 'y' })));
  const { headers, rows } = fromExportJson(doc);
  assert.deepStrictEqual(headers, ['id', 'comments', 'is_active', 'timestamp', 'note']);
  const sqlRow = (r) => columns.map((c) => jsonValue(r[c.name], c.type));
  assert.deepStrictEqual(sqlRow(rows[0]), [7, 'ห้ามวาง\nกลับหัว, "ระวัง"', 0, '2026-07-04T11:19:01.000', '']);
  assert.deepStrictEqual(sqlRow(rows[1]), [8, null, 1, null, 'NULL']);
});

test('fromExportJson rejects a malformed file', () => {
  assert.throws(() => fromExportJson({ rows: [] }), /columns/);
});

test('export never includes users or logs', () => {
  for (const t of ['users', 'alert_recipients', 'activity_log', 'order_date_log', 'plan_runs', 'plan_run_rows']) {
    assert.ok(!DATA_TABLES.includes(t), `${t} must not be exported`);
  }
});

test('parseArgs: --server/--db/--out/--only', () => {
  const a = parseArgs(['--server=PLBSG04\\SQLEXPRESS', '--db=MSE', '--out=X:/t', '--only=orders']);
  assert.strictEqual(a.server, 'PLBSG04\\SQLEXPRESS');
  assert.strictEqual(a.db, 'MSE');
  assert.strictEqual(a.out, 'X:/t');
  assert.deepStrictEqual([...a.only], ['orders']);
});
