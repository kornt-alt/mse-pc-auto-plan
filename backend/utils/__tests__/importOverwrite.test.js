const test = require('node:test');
const assert = require('node:assert');
const { summarizeOverwrite } = require('../importOverwrite');

const KEY = ['model', 'flow_index', 'step_index', 'machine'];
const FIELDS = [
  { field: 'cycle_time', type: 'number' },
  { field: 'comments', type: 'text' },
  { field: 'jigs', type: 'jigs' },
];
const row = (o) => ({ model: 'A', flow_index: 0, step_index: 0, machine: 'MC9', cycle_time: 10, comments: '', jigs: ['-'], ...o });
const run = (existing, incoming, replaceAll) => summarizeOverwrite({
  existing, incoming, replaceAll, keyFields: KEY, compareFields: FIELDS, describe: (r) => `${r.model}/${r.machine}`,
});

test('reports a web-edited CT with old and new value', () => {
  const s = run([row({ cycle_time: 4.5 })], [row()]);
  assert.strictEqual(s.rows_changed, 1);
  assert.strictEqual(s.models_changed, 1);
  assert.deepStrictEqual(s.samples, [{ name: 'A/MC9', changes: [{ field: 'cycle_time', from: 4.5, to: 10 }] }]);
});

test('identical file → nothing; blank/null/dash and jig order are not changes', () => {
  const s = run(
    [row({ comments: null, jigs: [null] }), row({ machine: 'MC10', jigs: ['J2', 'J1'] })],
    [row({ machine: 'mc9 ' }), row({ machine: 'MC10', jigs: ['J1', 'J2'] })]
  );
  assert.strictEqual(s.rows_changed, 0);
  assert.strictEqual(s.removed.count, 0);
});

test('disabled machine in the file is reported as re-enabled', () => {
  const s = run([row({ is_active: false }), row({ machine: 'MC8', is_active: true })], [row(), row({ machine: 'MC8' })]);
  assert.deepStrictEqual(s.reenabled, { count: 1, names: ['A/MC9'] });
});

test('machines missing from the file are removed; missing models are lost only in replace-all', () => {
  const existing = [row(), row({ machine: 'MC8' }), row({ model: 'B' })];
  const partial = run(existing, [row()], false);
  assert.deepStrictEqual(partial.removed, { count: 1, names: ['A/MC8'] });
  assert.strictEqual(partial.models_lost.count, 0);
  assert.deepStrictEqual(run(existing, [row()], true).models_lost, { count: 1, names: ['B'] });
});

test('duplicate keys pair up in order', () => {
  const s = run([row({ cycle_time: 1 }), row({ cycle_time: 2 })], [row({ cycle_time: 1 }), row({ cycle_time: 2 })]);
  assert.strictEqual(s.rows_changed, 0);
});
