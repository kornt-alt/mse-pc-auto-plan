const test = require('node:test');
const assert = require('node:assert');
const { cellValue, planColumns, checkDbGuard, parseArgs, buildInsertBatches } = require('../../scripts/loadDevData');

test('buildInsertBatches: IDENTITY_INSERT ON/OFF sits in the same text as every INSERT chunk', () => {
  // sp_executesql drops a SET when its own call ends — a separate SET call has no effect (seen on dev)
  const cols = ['[id]', '[name]'];
  const rows = Array.from({ length: 1500 }, (_, i) => [i + 1, `n${i}`]);
  const batches = buildInsertBatches('[product_master]', cols, rows, { identity: true });
  assert.strictEqual(batches.length, 2); // 1000 rows per chunk at 2 columns
  for (const b of batches) {
    assert.match(b.text, /^SET IDENTITY_INSERT \[product_master\] ON; INSERT INTO \[product_master\] \(\[id\], \[name\]\) VALUES /);
    assert.match(b.text, /SET IDENTITY_INSERT \[product_master\] OFF;$/);
  }
  assert.strictEqual(Object.keys(batches[0].params).length, 2000);
  assert.strictEqual(batches[1].params.p0_0, 1001);
  const plain = buildInsertBatches('[system_settings]', ['[id]'], [[1]]);
  assert.strictEqual(plain[0].text, 'INSERT INTO [system_settings] ([id]) VALUES (@p0_0);');
  assert.deepStrictEqual(buildInsertBatches('[x]', ['[a]'], []), []);
});

test('cellValue: NULL text and blank become null', () => {
  assert.strictEqual(cellValue('NULL', 'nvarchar'), null);
  assert.strictEqual(cellValue('null', 'int'), null);
  assert.strictEqual(cellValue('', 'nvarchar'), null);
  assert.strictEqual(cellValue(undefined, 'nvarchar'), null);
  assert.strictEqual(cellValue('NL9', 'nvarchar'), 'NL9');
});

test('cellValue: datetime columns become ISO, date-as-string columns untouched', () => {
  assert.strictEqual(cellValue('2026-07-04 11:19:01.917', 'datetime'), '2026-07-04T11:19:01.917');
  assert.strictEqual(cellValue('2026-07-20 11:23:50', 'DATETIME2'), '2026-07-20T11:23:50');
  assert.strictEqual(cellValue('2026-07-04 11:19:01', 'nvarchar'), '2026-07-04 11:19:01');
  assert.strictEqual(cellValue('2026-07-04', 'datetime'), '2026-07-04');
});

test('planColumns: matches case-insensitively, reports extras and defaults', () => {
  const db = [
    { name: 'id', type: 'int' },
    { name: 'machine', type: 'nvarchar' },
    { name: 'is_active', type: 'bit' },
    { name: 'timestamp', type: 'datetime' },
  ];
  const r = planColumns(['id', 'MACHINE', 'timestamp', 'legacy_col'], db);
  assert.deepStrictEqual(r.load.map((c) => [c.header, c.name, c.type]), [
    ['id', 'id', 'int'],
    ['MACHINE', 'machine', 'nvarchar'],
    ['timestamp', 'timestamp', 'datetime'],
  ]);
  assert.deepStrictEqual(r.skipped, ['legacy_col']);
  assert.deepStrictEqual(r.defaulted, ['is_active']);
});

test('checkDbGuard: only *_DEV passes unless --allow-db names it exactly', () => {
  assert.strictEqual(checkDbGuard('MSE_DEV', null), null);
  assert.strictEqual(checkDbGuard('mse_dev', null), null);
  assert.match(checkDbGuard('MSE', null), /_DEV/);
  assert.match(checkDbGuard('MSE', 'MSE_TEST'), /_DEV/);
  assert.strictEqual(checkDbGuard('MSE_TEST', 'MSE_TEST'), null);
  assert.match(checkDbGuard('', null), /DB_NAME/);
});

test('parseArgs: dry-run by default, parses --only/--dir/--allow-db', () => {
  const d = parseArgs([]);
  assert.strictEqual(d.apply, false);
  assert.strictEqual(d.only, null);
  const a = parseArgs(['--apply', '--only=orders, machine_config', '--dir=X:/csv', '--allow-db=MSE_TEST']);
  assert.strictEqual(a.apply, true);
  assert.deepStrictEqual([...a.only], ['orders', 'machine_config']);
  assert.strictEqual(a.dir, 'X:/csv');
  assert.strictEqual(a.allowDb, 'MSE_TEST');
});
