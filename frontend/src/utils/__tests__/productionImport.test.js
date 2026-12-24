import { fetchSapForBatches, countSap, buildReport, trimSapRow } from '../productionImport';

const raw = { OrderNumber: '1', MaterialDescription: 'A/B', Secret: 'x', TotalOrderQuantity: 5 };

test('ดึงทีละใบ แยก ok/empty/error และตัด field ที่ไม่ใช้', async () => {
  const fetchOne = jest.fn(async (co) => {
    if (co === '2') return [];
    if (co === '3') throw new Error('พัง');
    return [raw];
  });
  const r = await fetchSapForBatches(['1', '2', '3'], fetchOne);
  const c = countSap(r.results);
  expect([c.ok, c.empty, c.error]).toEqual([['1'], ['2'], ['3']]);
  expect(r.results['1'].rows[0]).toEqual(trimSapRow(raw));
  expect(r.results['1'].rows[0].Secret).toBeUndefined();
  expect(r.fields).toContain('Secret');

  const again = jest.fn(async () => [raw]);
  const r2 = await fetchSapForBatches(['1', '2', '3'], again, { previous: r });
  expect(again.mock.calls).toEqual([['3']]);
  expect(countSap(r2.results).error).toEqual([]);
});

test('error ติดกัน 5 ครั้ง = หยุด ไม่ยิงต่อทั้งหมด', async () => {
  const fetchOne = jest.fn(async () => { throw new Error('เน็ตหลุด'); });
  const r = await fetchSapForBatches(Array.from({ length: 100 }, (_, i) => String(i)), fetchOne);
  expect(r.stopped).toBe(true);
  expect(fetchOne.mock.calls.length).toBeLessThan(10);
});

test('รายงานสร้างได้แม้ดึง SAP ไม่สำเร็จ และบอก field ที่ขาด', () => {
  const base = { fileName: 'a.xlsx', time: 't', batches: ['1'], other: ['EN1'] };
  const fail = buildReport({ ...base, sap: { results: { 1: { status: 'error', rows: [], error: 'token หมดอายุ' } }, fields: null }, result: null, error: 'ล้ม' });
  expect(fail).toMatch(/ไม่มีอะไรถูกบันทึก/);
  expect(fail).toMatch(/token หมดอายุ/);
  const ok = buildReport({ ...base, sap: { results: { 1: { status: 'ok', rows: [trimSapRow(raw)] } }, fields: Object.keys(raw) }, result: { ok: true, committed: false, report: '## สรุปยอด' } });
  expect(ok).toMatch(/ยังไม่บันทึก/);
  expect(ok).toMatch(/GRQtyForOrderItem/);
  expect(ok).toMatch(/## สรุปยอด/);
});
