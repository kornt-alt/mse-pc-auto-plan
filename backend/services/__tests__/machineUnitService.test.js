const test = require('node:test');
const assert = require('node:assert');
const { toUnitMap } = require('../machineUnitService');

test('toUnitMap: keys trimmed+upper, bad units dropped', () => {
  assert.deepStrictEqual(
    toUnitMap([{ machine: ' wash ', unit: 'day' }, { machine: 'MC9', unit: 'MINUTE' }, { machine: 'X', unit: 'HOUR' }, { machine: '', unit: 'DAY' }]),
    { WASH: 'DAY', MC9: 'MINUTE' }
  );
  assert.deepStrictEqual(toUnitMap(null), {});
});
