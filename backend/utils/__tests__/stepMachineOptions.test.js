const test = require('node:test');
const assert = require('node:assert');
const { buildStepMachineOptions } = require('../stepMachineOptions');

const routingRows = [
  { flow_index: 0, step_index: 0, step_name: 'CUT' },
  { flow_index: 0, step_index: 1, step_name: ' fin ' },
  { flow_index: 1, step_index: 0, step_name: 'CUT' },
];
const machineRows = [
  { flow_index: 0, step_index: 1, alternative_index: 1, machine: 'MC-B' },
  { flow_index: 0, step_index: 1, alternative_index: 0, machine: 'MC-A' },
  { flow_index: 0, step_index: 1, alternative_index: 2, machine: 'MC-OFF', is_active: false },
  { flow_index: 0, step_index: 0, alternative_index: 0, machine: 'NL1' },
  { flow_index: 1, step_index: 0, alternative_index: 0, machine: 'NL9' },
  { flow_index: 1, step_index: 0, alternative_index: 1, machine: 'NL1' },
];

test('one flow: alternatives in alternative_index order, inactive dropped, key trimmed+upper', () => {
  const m = buildStepMachineOptions({ routingRows, machineRows, flowIndex: 0 });
  assert.deepStrictEqual(m.get('FIN'), ['MC-A', 'MC-B']);
  assert.deepStrictEqual(m.get('CUT'), ['NL1']);
});

test('flowIndex null: union across flows without duplicates', () => {
  const m = buildStepMachineOptions({ routingRows, machineRows, flowIndex: null });
  assert.deepStrictEqual(m.get('CUT'), ['NL1', 'NL9']);
});

test('is_active 0 is dropped too; missing routing gives empty map', () => {
  const m = buildStepMachineOptions({ routingRows, machineRows: [{ flow_index: 0, step_index: 0, alternative_index: 0, machine: 'X', is_active: 0 }], flowIndex: 0 });
  assert.strictEqual(m.has('CUT'), false);
  assert.strictEqual(buildStepMachineOptions({ routingRows: [], machineRows, flowIndex: 0 }).size, 0);
});
