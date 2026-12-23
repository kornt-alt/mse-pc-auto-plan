const test = require('node:test');
const assert = require('node:assert');
const { createAutoReplanJob } = require('../autoReplanJob');

const makeDeps = (over = {}) => {
  let locked = false;
  const calls = { replan: 0, released: 0 };
  const deps = {
    now: () => '2026-12-22 07:01:00',
    lastPlan: () => '2026-12-21 19:00:00',
    countNewRecords: async () => 3,
    lock: {
      tryAcquire: () => (locked ? false : (locked = true)),
      release: () => { locked = false; calls.released += 1; },
    },
    runReplan: async () => { calls.replan += 1; return { message: 'ok' }; },
    log: () => {},
    ...over,
  };
  return { deps, calls, setLocked: (v) => { locked = v; } };
};
const job = (deps) => createAutoReplanJob({ times: ['07:00', '19:00'], deps });

test('shift start + new output → replans once per slot and releases the lock', async () => {
  const { deps, calls } = makeDeps();
  const j = job(deps);
  assert.strictEqual(await j.tick(), 'ran');
  assert.strictEqual(await j.tick(), 'idle'); // same slot again
  assert.strictEqual(calls.replan, 1);
  assert.strictEqual(calls.released, 1);
});

test('outside shift start → idle', async () => {
  const { deps, calls } = makeDeps({ now: () => '2026-12-22 10:00:00' });
  assert.strictEqual(await job(deps).tick(), 'idle');
  assert.strictEqual(calls.replan, 0);
});

test('no plan yet / no new output → skip', async () => {
  assert.strictEqual(await job(makeDeps({ lastPlan: () => '-' }).deps).tick(), 'no-plan');
  assert.strictEqual(await job(makeDeps({ countNewRecords: async () => 0 }).deps).tick(), 'no-new-output');
});

test('someone else is planning → skip, do not release their lock', async () => {
  const m = makeDeps();
  m.setLocked(true);
  assert.strictEqual(await job(m.deps).tick(), 'busy');
  assert.strictEqual(m.calls.replan, 0);
  assert.strictEqual(m.calls.released, 0);
});

test('replan throws → error logged, lock released, never rejects', async () => {
  const { deps, calls } = makeDeps({ runReplan: async () => { throw new Error('boom'); } });
  assert.strictEqual(await job(deps).tick(), 'error');
  assert.strictEqual(calls.released, 1);
});
