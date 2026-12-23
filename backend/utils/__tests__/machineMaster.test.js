const test = require('node:test');
const assert = require('node:assert');
const { keywordUnit, summarizeMachines, registerAllRows } = require('../machineMaster');

const KW = ['WASH', 'OQC'];

test('keywordUnit: DAY / MINUTE / MIXED, HEAT steps ignored', () => {
  assert.strictEqual(keywordUnit('WASH', ['WASH', 'WASH'], KW), 'DAY');
  assert.strictEqual(keywordUnit('MC9', ['1ST', '2ND', 'HEAT-T'], KW), 'MINUTE');
  assert.strictEqual(keywordUnit('MC9', ['1ST', 'OQC'], KW), 'MIXED');
  assert.strictEqual(keywordUnit('HEAT-X', ['HEAT'], ['HEAT-X']), 'DAY');
});

const configRows = [
  { machine: 'MC9', model: 'A', step_name: '1ST' },
  { machine: 'MC9', model: 'B', step_name: '1ST' },
  { machine: 'WASH', model: 'A', step_name: 'WASH' },
  { machine: 'MIX', model: 'A', step_name: '1ST' },
  { machine: 'MIX', model: 'A', step_name: 'OQC' },
];

test('summarizeMachines: union, registry wins, calendar warning', () => {
  const rows = summarizeMachines({
    configRows,
    masterRows: [{ machine: 'wash', unit: 'MINUTE', machine_group: 'G' }, { machine: 'OLD', unit: 'DAY' }],
    calendarRows: [{ machine: 'MC9', last_date: '2026-12-31', days_ahead: 5 }],
    keywords: KW,
  });
  const by = Object.fromEntries(rows.map((r) => [r.machine, r]));
  assert.deepStrictEqual(rows.map((r) => r.machine), ['MC9', 'MIX', 'OLD', 'WASH']);
  assert.strictEqual(by.MC9.model_count, 2);
  assert.strictEqual(by.MC9.needs_calendar, false);
  assert.strictEqual(by.WASH.unit, 'MINUTE');
  assert.strictEqual(by.WASH.unit_source, 'master');
  assert.strictEqual(by.WASH.keyword_unit, 'DAY');
  assert.strictEqual(by.WASH.needs_calendar, true); // registered MINUTE, no calendar
  assert.strictEqual(by.MIX.unit, 'MIXED');
  assert.strictEqual(by.OLD.in_routing, false);
  assert.strictEqual(by.OLD.needs_calendar, false);
});

test('registerAllRows: only unregistered routing machines, MIXED skipped', () => {
  const rows = summarizeMachines({ configRows, masterRows: [{ machine: 'MC9', unit: 'MINUTE' }], keywords: KW });
  assert.deepStrictEqual(registerAllRows(rows), [{ machine: 'WASH', unit: 'DAY' }]);
});
