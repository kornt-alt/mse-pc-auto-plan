// services/importCompare.js — ส่วน DB ของคำเตือน "ไฟล์นี้จะทับอะไร" ใน preview ของ Import (2026-12-23)
// อ่านอย่างเดียว เรียกเฉพาะตอน dry_run · การเทียบอยู่ที่ utils/importOverwrite.js (pure)
'use strict';
const { query } = require('../db/pool');
const { summarizeOverwrite } = require('../utils/importOverwrite');

// แถวเดิมที่ import จะลบ — models = null คือทั้งตาราง · table/columns เป็น literal ในโค้ด ไม่ใช่ input ผู้ใช้
async function selectExisting(table, columns, models) {
  const cols = columns.join(', ');
  if (!models) return query(`SELECT ${cols} FROM ${table} ORDER BY id`);
  const out = [];
  for (let i = 0; i < models.length; i += 1000) {
    const p = {};
    const inc = models.slice(i, i + 1000).map((m, j) => { p[`m${j}`] = m; return `@m${j}`; }).join(',');
    out.push(...(await query(`SELECT ${cols} FROM ${table} WHERE model IN (${inc}) ORDER BY id`, p)));
  }
  return out;
}

const toObject = (columns, row) => Object.fromEntries(columns.map((c, i) => [c, row[i]]));
// เลข Flow/Step เป็น index ดิบ = เลขเดียวกับในไฟล์ (FlowIndex/StepIndex) ให้ค้นในไฟล์เจอ
const describe = (last) => (r) => `${r.model} · Flow ${r.flow_index} Step ${r.step_index} · ${r[last]}`;

// คืนฟังก์ชัน (rows, models) ให้ writeConfigTable เรียก — rows เป็น array ตามตำแหน่ง columns
// (จิ๊กเสริมอยู่ช่อง extrasIdx — ดู utils/machineImportRow.js)
const compareMachines = ({ columns, extrasIdx, hasComments, hasHandling, hasJigTable }) =>
  async (rows, models) => {
    const hasActive =
      (await query("SELECT COL_LENGTH('machine_config','is_active') AS c"))[0].c != null;
    const existing = await selectExisting(
      'machine_config', ['id', ...columns, ...(hasActive ? ['is_active'] : [])], models
    );
    const extraJigs = new Map();
    if (hasJigTable) {
      for (const e of await query('SELECT machine_config_id, jig_id FROM machine_config_jig')) {
        if (!extraJigs.has(e.machine_config_id)) extraJigs.set(e.machine_config_id, []);
        extraJigs.get(e.machine_config_id).push(e.jig_id);
      }
    }
    return summarizeOverwrite({
      existing: existing.map((r) => ({ ...r, jigs: [r.jig_id, ...(extraJigs.get(r.id) || [])] })),
      incoming: rows.map((r) => {
        const o = toObject(columns, r);
        return { ...o, jigs: [o.jig_id, ...(r[extrasIdx] || [])] };
      }),
      replaceAll: models === null,
      keyFields: ['model', 'flow_index', 'step_index', 'machine'],
      compareFields: [
        { field: 'cycle_time', type: 'number' },
        ...(hasHandling ? [{ field: 'handling_time', type: 'number' }] : []),
        { field: 'setup_time', type: 'number' },
        { field: 'jigs', type: 'jigs' },
        ...(hasComments ? [{ field: 'comments', type: 'text' }] : []),
      ],
      describe: describe('machine'),
    });
  };

const ROUTING_COLUMNS = ['model', 'flow_index', 'step_index', 'step_name', 'setup_group'];
const compareRouting = async (rows, models) => summarizeOverwrite({
  existing: await selectExisting('routing_config', ROUTING_COLUMNS, models),
  incoming: rows.map((r) => toObject(ROUTING_COLUMNS, r)),
  replaceAll: models === null,
  keyFields: ['model', 'flow_index', 'step_index'],
  compareFields: [{ field: 'step_name', type: 'text' }, { field: 'setup_group', type: 'text' }],
  describe: describe('step_name'),
});

module.exports = { compareMachines, compareRouting };
