// services/calendarWrite.js — เขียนช่องปฏิทิน (upsert ตาม machine+date) ภายในทรานแซกชันของผู้เรียก
// แยกจาก routes/calendar.js เพราะ "ตั้งค่าแบบกลุ่ม" ส่งมาได้เป็นหมื่นช่อง: UPDATE ทีละช่อง = หมื่น round trip
// จึงรวมเป็นก้อนละ UPDATE_CHUNK ช่องต่อ statement (mssql จำกัด ~2100 params · ช่องละ 3 params)
const { bulkInsert } = require('../db/bulk');
const { cellKey, dateRange, splitByExisting } = require('../utils/calendarCells');

const UPDATE_CHUNK = 600;

// t = helpers จาก transaction(fn) · cells ผ่าน normalizeCells มาแล้ว (ไม่มีช่องซ้ำ)
const writeCells = async (t, cells) => {
  const { min, max } = dateRange(cells);
  const existing = await t.query(
    'SELECT machine, date FROM calendar_config WHERE date >= @s AND date <= @e',
    { s: min, e: max }
  );
  const existingSet = new Set(
    existing.map((r) => cellKey(String(r.machine ?? '').trim(), String(r.date ?? '').trim()))
  );
  const { toInsert, toUpdate } = splitByExisting(cells, existingSet);

  await bulkInsert(
    t,
    'calendar_config',
    ['machine', 'date', 'available_time'],
    toInsert.map((c) => [c.machine, c.date, c.available_time])
  );

  for (let i = 0; i < toUpdate.length; i += UPDATE_CHUNK) {
    const params = {};
    const values = toUpdate.slice(i, i + UPDATE_CHUNK).map((c, n) => {
      params[`m${n}`] = c.machine;
      params[`d${n}`] = c.date;
      params[`v${n}`] = c.available_time;
      return `(@m${n},@d${n},@v${n})`;
    });
    await t.query(
      `UPDATE c SET available_time = v.available_time
         FROM calendar_config c
         JOIN (VALUES ${values.join(',')}) AS v(machine, date, available_time)
           ON c.machine = v.machine AND c.date = v.date`,
      params
    );
  }
  return { inserted: toInsert.length, updated: toUpdate.length };
};

module.exports = { writeCells, UPDATE_CHUNK };
