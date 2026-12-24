const { test } = require('node:test');
const assert = require('node:assert');
const { writeCells, UPDATE_CHUNK } = require('../calendarWrite');

const fakeT = (existing) => {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      return /^SELECT/.test(sql) ? existing : [];
    },
  };
};

test('writeCells: แยก insert/update ถูกช่อง และส่งค่าถูกคู่', async () => {
  const t = fakeT([{ machine: 'NL9 ', date: '2026-08-03' }]);
  const out = await writeCells(t, [
    { machine: 'NL9', date: '2026-08-03', available_time: 600 },
    { machine: 'MC9', date: '2026-08-04', available_time: 0 },
  ]);
  assert.deepStrictEqual(out, { inserted: 1, updated: 1 });
  assert.deepStrictEqual(t.calls[0].params, { s: '2026-08-03', e: '2026-08-04' });
  const upd = t.calls.find((c) => /^UPDATE/.test(c.sql));
  assert.deepStrictEqual(upd.params, { m0: 'NL9', d0: '2026-08-03', v0: 600 });
});

test('writeCells: ก้อนใหญ่ถูกแบ่ง ไม่เกินเพดาน 2100 params ต่อ statement และครบทุกช่อง', async () => {
  const cells = Array.from({ length: UPDATE_CHUNK * 2 + 1 }, (_, i) => ({
    machine: `M${i}`, date: '2026-08-03', available_time: 1240,
  }));
  const t = fakeT(cells);
  assert.deepStrictEqual(await writeCells(t, cells), { inserted: 0, updated: cells.length });
  const ups = t.calls.filter((c) => /^UPDATE/.test(c.sql));
  assert.strictEqual(ups.length, 3);
  for (const c of ups) assert.ok(Object.keys(c.params).length <= 2100);
  assert.strictEqual(ups.reduce((n, c) => n + Object.keys(c.params).length / 3, 0), cells.length);
});
