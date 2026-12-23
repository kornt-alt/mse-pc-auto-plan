const test = require('node:test');
const assert = require('node:assert');
const { parseTimes, dueSlot } = require('../autoReplan');

test('parseTimes: trims, pads, sorts, dedupes, drops junk', () => {
  assert.deepStrictEqual(parseTimes(' 19:00,7:00, 07:00 ,25:00,abc,'), ['07:00', '19:00']);
  assert.deepStrictEqual(parseTimes(''), []);
  assert.deepStrictEqual(parseTimes(undefined), []);
});

test('dueSlot: inside [slot, slot+window) only', () => {
  const T = ['07:00', '19:00'];
  assert.strictEqual(dueSlot('2026-12-22 06:59:59', T), null);
  assert.strictEqual(dueSlot('2026-12-22 07:00:00', T), '2026-12-22 07:00');
  assert.strictEqual(dueSlot('2026-12-22 07:14:59', T), '2026-12-22 07:00');
  assert.strictEqual(dueSlot('2026-12-22 07:15:00', T), null);
  assert.strictEqual(dueSlot('2026-12-22 19:05', T), '2026-12-22 19:00');
  assert.strictEqual(dueSlot('2026-12-22 12:00', T), null);
});

test('dueSlot: bad input → null', () => {
  assert.strictEqual(dueSlot('-', ['07:00']), null);
  assert.strictEqual(dueSlot('2026-12-22 07:00', []), null);
});
