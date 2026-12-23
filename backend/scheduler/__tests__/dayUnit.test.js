const test = require('node:test');
const assert = require('node:assert');
const { isDayUnitMachine, isDayUnitStep, machineUnitOf } = require('../dayUnit');

const KW = ['WASH', 'INSPEC', 'OQC'];

test('no registry → old keyword rule', () => {
  assert.strictEqual(isDayUnitStep('WASH', 'MC9', KW), true);
  assert.strictEqual(isDayUnitStep('2ND', 'INSPEC', KW), true);
  assert.strictEqual(isDayUnitStep('2ND', 'MC9', KW), false);
  assert.strictEqual(isDayUnitStep('HEAT X', 'MC9', KW), true);
  assert.strictEqual(isDayUnitMachine('INSPEC', KW, {}), true);
});

test('registry MINUTE beats keyword on both machine and step name', () => {
  const units = { INSPEC: 'MINUTE', MC9: 'MINUTE' };
  assert.strictEqual(isDayUnitStep('INSPEC', 'INSPEC', KW, units), false);
  assert.strictEqual(isDayUnitStep('WASH', 'MC9', KW, units), false);
  assert.strictEqual(isDayUnitMachine('inspec ', KW, units), false);
});

test('registry DAY works on a machine with no keyword', () => {
  const units = { 'BLACKENING MSE': 'DAY' };
  assert.strictEqual(isDayUnitStep('BLACKENING', 'BLACKENING MSE', KW, units), true);
  assert.strictEqual(isDayUnitMachine('BLACKENING MSE', KW, units), true);
});

test('HEAT step stays day even when the machine is registered MINUTE', () => {
  assert.strictEqual(isDayUnitStep('HEAT-TREATMENT', 'MC9', KW, { MC9: 'MINUTE' }), true);
});

test('machineUnitOf: registered unit or null', () => {
  assert.strictEqual(machineUnitOf(' mc9', { MC9: 'DAY' }), 'DAY');
  assert.strictEqual(machineUnitOf('MC9', {}), null);
  assert.strictEqual(machineUnitOf('MC9', null), null);
});
