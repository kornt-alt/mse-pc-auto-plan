// Routing & Machine Config — port จาก OLD_BACKUP/backend/routers/api.py พฤติกรรม 1:1
//   config อ่าน/แก้: L2569-2798, bulk new model: L2822-2876, missing/recommend/search: L3077-3175,
//   delete/add flow: L3236-3443
// mount ที่ /api → path เปล่า (/routing_machine_config, /routing_config/*, /machine_config/*, /routing/*)
//
// FIX (อนุมัติ 2026-07-21 — ต่างจากระบบเดิม):
//   - เดิมไม่มี auth ทุก endpoint → JWT guard: GET(read)=ADMIN/PLANNER/MFG, mutation=ADMIN/PLANNER
//   - multi-statement mutation (insert_step / delete_flow / delete-step / bulk_create) ห่อ transaction()
//     (เดิม autocommit ทีละ statement — พังกลางคันข้อมูลค้าง)
//   - recommend-copy: เดิมประกาศ route ซ้ำ 2 ครั้ง (FastAPI first-match ชนะ → เวอร์ชัน OrderModel
//     ทำงานจริง, เวอร์ชัน ProductMaster เป็น dead code) → port เวอร์ชันเดียวใช้ ProductMaster
//     (ตัวที่ engineer ตั้งใจ) ตัด dead dup ทิ้ง
const express = require('express');
const { query, execute, transaction } = require('../db/pool');
const { bulkInsert } = require('../db/bulk');
const { verifyToken, requireRole } = require('../middleware/auth');
const { sendError } = require('../middleware/errorHandler');
const { markEditOnSuccess } = require('../middleware/markEdit');
const { familyPrefix } = require('../services/routingSuggest');
const { parseReorder, planReorder, remapWip } = require('../utils/routingOrder');
const timestamps = require('../state/timestamps');
const { parseBulkEdit, findEmptiedSteps } = require('../utils/routingBulkEdit');
const { parseTimeEdits } = require('../utils/routingTimes');
const { isDayUnitStep } = require('../scheduler/dayUnit');
const { DAY_UNIT_KEYWORDS } = require('../config/constants');
const { loadMachineUnits } = require('../services/machineUnitService');

const router = express.Router();

// ---- ตารางลูก machine_config_jig (จิ๊กเสริมของแถวที่ต้องใช้หลายจิ๊กพร้อมกัน) ----
// สร้างด้วย DDL รันมือ — ไม่มีตาราง = ไม่มีแถวไหนใช้จิ๊กเสริม = พฤติกรรมเดิมทุกอย่าง
const hasExtraJigTable = async () =>
  (await query("SELECT OBJECT_ID('machine_config_jig') AS id"))[0].id != null;

// ---- คอลัมน์ machine_config.handling_time (เวลาหยิบจับ นาที/ชิ้น) ----
// เพิ่มด้วย DDL รันมือเช่นกัน — ไม่มีคอลัมน์ = ตัดออกจาก INSERT/UPDATE ไม่ใช่พัง
// (ค่า DEFAULT 0 ของคอลัมน์ทำให้แถวที่ไม่ได้ส่งค่ามาได้พฤติกรรมเดิมอยู่แล้ว)
const hasHandlingCol = async () =>
  (await query("SELECT COL_LENGTH('machine_config','handling_time') AS c"))[0].c != null;

// เวลาหยิบจับที่รับมาจาก body — ไม่ส่ง/ส่งค่าใช้ไม่ได้ → 0 (เท่าค่า DEFAULT ของคอลัมน์)
const handlingOr0 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

// จิ๊กเสริมของแถวใน model หนึ่ง → Map<machine_config_id, jig[]>
const loadExtraJigs = async (model) => {
  if (!(await hasExtraJigTable())) return new Map();
  const rows = await query(
    `SELECT j.machine_config_id, j.jig_id
       FROM machine_config_jig j
       JOIN machine_config m ON m.id = j.machine_config_id
      WHERE m.model = @model
      ORDER BY j.jig_id`,
    { model }
  );
  const map = new Map();
  for (const r of rows) {
    const list = map.get(r.machine_config_id) ?? [];
    list.push(r.jig_id);
    map.set(r.machine_config_id, list);
  }
  return map;
};

// เขียนชุดจิ๊กเสริมของแถวหนึ่งใหม่ทั้งชุด (ต้องอยู่ใน transaction ของผู้เรียก)
// ⚠️ กันไม่ให้จิ๊กเสริมซ้ำกับจิ๊กหลัก ไม่งั้นตัวนับ "ใช้กับกี่รายการ" จะนับแถวเดียวสองครั้ง
const replaceExtraJigs = async (t, machineConfigId, primaryJig, extras) => {
  await t.query('DELETE FROM machine_config_jig WHERE machine_config_id = @id', {
    id: machineConfigId,
  });
  const primary = String(primaryJig ?? '').trim();
  const list = [...new Set((extras || [])
    .map((v) => String(v ?? '').trim())
    .filter((v) => v && v !== '-' && v !== primary))];
  for (const jig of list) {
    await t.query(
      'INSERT INTO machine_config_jig (machine_config_id, jig_id) VALUES (@id, @jig)',
      { id: machineConfigId, jig }
    );
  }
};

// ⚠️ ไม่มี FK ในสคีมานี้ — ทุกจุดที่ลบแถว machine_config ต้องเรียกตัวนี้ใน transaction เดียวกัน
// ไม่งั้นเหลือแถวกำพร้าชี้ id ที่ถูกลบไปแล้วสะสมไปเรื่อย ๆ
const deleteExtraJigsWhere = async (t, whereSql, params) => {
  await t.query(
    `DELETE FROM machine_config_jig
      WHERE machine_config_id IN (SELECT id FROM machine_config WHERE ${whereSql})`,
    params
  );
};
const readRoles = requireRole('ADMIN', 'PLANNER', 'MFG');
const writeRoles = requireRole('ADMIN', 'PLANNER');

// ================================================================
// GET /api/routing_machine_config?model= (L2569) — routing + machine ของ model
// ================================================================
router.get('/routing_machine_config', verifyToken, readRoles, async (req, res) => {
  try {
    const model = req.query.model;
    if (!model) return res.json({ routing: [], machine: [], wip_refs: 0 });
    const routing = await query(
      'SELECT * FROM routing_config WHERE model = @model ORDER BY flow_index, step_index',
      { model }
    );
    const machine = await query(
      'SELECT * FROM machine_config WHERE model = @model ORDER BY flow_index, step_index, alternative_index',
      { model }
    );
    // จิ๊กเสริมแนบไปกับแถว — หน้าเว็บโชว์เป็นลิสต์เดียว [jig_id, ...extra_jigs]
    const extraJigs = await loadExtraJigs(model);
    for (const m of machine) m.extra_jigs = extraJigs.get(m.id) ?? [];
    // wip_refs = จำนวน order ที่ "ตรึง" ตำแหน่ง WIP ไว้ด้วยเลข index ของ model นี้
    // (orders.wip_flow_index / wip_start_step_index เข้า engine ตรง ๆ ที่ scheduler/planBuilder.js:31-32)
    // POST /routing_config/reorder ปรับเลขพวกนี้ตามให้เอง — UI ใช้บอกว่ามี order ที่อาจถูกปรับ
    // เป็นคีย์ที่ **เพิ่มเข้ามา** ไม่ได้เปลี่ยนของเดิม (wizard อ่านแค่ .routing/.machine)
    const wipRows = await query(
      `SELECT COUNT(*) AS c FROM orders
       WHERE model = @model AND is_deleted != 1
         AND (wip_flow_index > 0 OR wip_start_step_index > 0)`,
      { model }
    );
    res.json({ routing, machine, wip_refs: wipRows[0]?.c ?? 0 });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// GET /api/routing_machine_config/check_duplicate/:model (L2822)
// (literal ก่อน /routing_machine_config อยู่ต่างเส้น method GET ต่างระดับ — วางก่อนไว้ชัดเจน)
// ================================================================
router.get('/routing_machine_config/check_duplicate/:model', verifyToken, readRoles, async (req, res) => {
  try {
    const rows = await query('SELECT TOP 1 id FROM routing_config WHERE model = @model', {
      model: req.params.model,
    });
    res.json({ is_duplicate: rows.length > 0 });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// POST /api/routing_machine_config/bulk_create (L2830) — สร้าง model ใหม่ 3 ตาราง
// ================================================================
router.post('/routing_machine_config/bulk_create', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const { new_model, routing_list = [], machine_list = [] } = req.body;
    const dup = await query('SELECT TOP 1 id FROM routing_config WHERE model = @model', {
      model: new_model,
    });
    if (dup.length > 0) return res.status(400).json({ message: 'Model name already exists!' });
    const withHandling = await hasHandlingCol();

    await transaction(async (t) => {
      // 1. routing
      if (routing_list.length) {
        const rows = routing_list.map((r) => [
          new_model,
          r.flow_index,
          r.step_index,
          r.step_name,
          r.setup_group,
        ]);
        await bulkInsert(t, 'routing_config', ['model', 'flow_index', 'step_index', 'step_name', 'setup_group'], rows);
      }
      // 2. machine
      if (machine_list.length) {
        const rows = machine_list.map((m) => [
          new_model,
          m.flow_index,
          m.step_index,
          m.alternative_index,
          m.machine,
          m.cycle_time,
          m.setup_time,
          m.jig_id,
          ...(withHandling ? [handlingOr0(m.handling_time)] : []),
        ]);
        await bulkInsert(
          t,
          'machine_config',
          [
            'model', 'flow_index', 'step_index', 'alternative_index', 'machine', 'cycle_time', 'setup_time', 'jig_id',
            ...(withHandling ? ['handling_time'] : []),
          ],
          rows
        );
      }
      // 3. product_master (ถ้ายังไม่มี) — desc จาก order, default setup_group=model, dept=CS, product=CW (L2857-2872)
      const existingPm = await t.query('SELECT TOP 1 model FROM product_master WHERE model = @model', {
        model: new_model,
      });
      if (existingPm.length === 0) {
        // หา description จากตาราง orders (ORM เดิม .first() — ไม่มี ORDER BY)
        const orderRow = await t.query('SELECT TOP 1 description FROM orders WHERE model = @model', {
          model: new_model,
        });
        const desc = orderRow.length ? String(orderRow[0].description ?? '').trim() : '';
        await t.query(
          `INSERT INTO product_master (model, description, setup_group, dept_code, product_code)
           VALUES (@model, @desc, @setup_group, @dept, @product)`,
          { model: new_model, desc, setup_group: new_model, dept: 'CS', product: 'CW' }
        );
      }
    });
    res.json({ message: 'New model created successfully' });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// GET /api/routing_review — ทุกแถวของ machine_config ทุก model (หน้า "ตรวจ CT ข้ามรุ่น")
// ไม่มีต้นฉบับใน Python — เพิ่มใหม่ 2026-12-22 หลังนำเข้า routing 629 รุ่นที่ CT ยังต้องไล่ตรวจ
//
// ชื่อ step มาจาก routing_config แบบ OUTER APPLY TOP 1 ไม่ใช่ LEFT JOIN — ถ้ามี routing ซ้ำ
// (model, flow, step) LEFT JOIN จะทำให้แถวเครื่องซ้ำและถูกแก้สองรอบ
// is_day_unit คำนวณด้วย isDayUnitStep ตัวเดียวกับ engine — บอกหน้าจอว่า CT แถวนั้นเป็น "วัน"
// ไม่ใช่ "นาที/ชิ้น" (ตาม SCHED_DAY_UNIT_KEYWORDS ของ process นี้ — แก้ .env ต้อง restart)
// ================================================================
router.get('/routing_review', verifyToken, readRoles, async (req, res) => {
  try {
    const withHandling = await hasHandlingCol();
    const withActive =
      (await query("SELECT COL_LENGTH('machine_config','is_active') AS c"))[0].c != null;
    const rows = await query(
      `SELECT m.id, m.model, m.flow_index, m.step_index, m.alternative_index, m.machine,
              m.cycle_time, m.setup_time
              ${withHandling ? ', m.handling_time' : ''}
              ${withActive ? ', m.is_active' : ''},
              r.step_name
         FROM machine_config m
         OUTER APPLY (SELECT TOP 1 rc.step_name FROM routing_config rc
                       WHERE rc.model = m.model AND rc.flow_index = m.flow_index
                         AND rc.step_index = m.step_index
                       ORDER BY rc.id) r
        ORDER BY m.model, m.flow_index, m.step_index, m.alternative_index, m.id`
    );
    const units = await loadMachineUnits(); // ทะเบียนเครื่องจักร — {} = keyword เดิม
    res.json({
      has_handling: withHandling,
      rows: rows.map((r) => ({
        ...r,
        handling_time: withHandling ? r.handling_time ?? 0 : 0,
        is_active: withActive ? r.is_active !== false && r.is_active !== 0 : true,
        step_name: r.step_name ?? null,
        is_day_unit: isDayUnitStep(r.step_name || '', r.machine || '', DAY_UNIT_KEYWORDS, units),
      })),
    });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// PUT /api/routing_review/times — แก้เวลา (CT / setup / handling) หลายแถว ข้ามหลาย model
// แก้ได้เฉพาะช่องเวลา — เหตุผลอยู่ที่หัว utils/routingTimes.js · ทั้งชุดอยู่ใน transaction เดียว
// ================================================================
router.put('/routing_review/times', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const { rows, error } = parseTimeEdits(req.body);
    if (error) return res.status(400).json({ message: error });

    const wantsHandling = rows.some((r) => r.handling_time !== undefined);
    if (wantsHandling && !(await hasHandlingCol())) {
      return res.status(503).json({
        message:
          'ยังไม่ได้เพิ่มคอลัมน์ machine_config.handling_time ในฐานข้อมูล (คำสั่ง DDL อยู่ใน CHANGELOG.md) — '
          + 'การแก้ช่อง "เวลาหยิบจับ" จึงยังบันทึกไม่ได้ ช่องอื่นแก้ได้ตามปกติ',
      });
    }

    // ทุก id ต้องยังอยู่จริง — หน้าที่เปิดค้างไว้ระหว่างมีคน import ทับ model นั้นจะมี id เก่า
    const found = new Set();
    for (let i = 0; i < rows.length; i += 1000) {
      const p = {};
      const inc = rows.slice(i, i + 1000).map((r, k) => { p[`i${k}`] = r.id; return `@i${k}`; }).join(',');
      for (const r of await query(`SELECT id FROM machine_config WHERE id IN (${inc})`, p)) found.add(r.id);
    }
    const missing = rows.filter((r) => !found.has(r.id)).length;
    if (missing > 0) {
      return res.status(409).json({
        message: `มี ${missing} แถวที่ไม่อยู่ในฐานข้อมูลแล้ว (routing ถูกแก้/นำเข้าทับจากที่อื่นระหว่างที่เปิดหน้าค้างไว้) — กดโหลดใหม่แล้วลองอีกครั้ง`,
      });
    }

    await transaction(async (t) => {
      for (const r of rows) {
        const sets = [];
        const params = { id: r.id };
        for (const f of ['cycle_time', 'setup_time', 'handling_time']) {
          if (r[f] !== undefined) {
            sets.push(`${f} = @${f}`);
            params[f] = r[f];
          }
        }
        await t.query(`UPDATE machine_config SET ${sets.join(', ')} WHERE id = @id`, params);
      }
    });
    res.json({ message: `✅ บันทึกเวลา ${rows.length} แถวแล้ว`, updated: rows.length });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// PUT /api/routing_machine_config/bulk_edit — แก้หลายแถวของ model เดียวในทีเดียว
//
// ไม่มีต้นฉบับใน Python — ระบบเดิมแก้ได้ทีละแถวผ่านไดอะล็อกเท่านั้น (PUT /routing_config/:id,
// PUT /machine_config/:id, PUT /machine_config/:id/active) การแก้ทั้งโมเดลจึงเป็นการเปิด-ปิด
// ไดอะล็อกสิบกว่ารอบ และถ้าพังกลางทางจะเหลือครึ่ง ๆ กลาง ๆ โดยไม่มีใครรู้
//
// ทั้งใบอยู่ใน transaction() เดียว — ตารางแก้ในช่องได้เลยทำให้คนกดบันทึกทีเดียวหลายสิบแถว
// เขียนผ่านครึ่งเดียวคือ routing ของโมเดลนั้นเพี้ยนแบบเงียบ ๆ
//
// ⚠️ ไม่รับเลข flow/step/alternative — ดูเหตุผลที่หัว utils/routingBulkEdit.js
// (ลำดับขั้นแก้ผ่าน /routing_config/reorder ซึ่งขยับสองตารางพร้อมกัน)
// ================================================================
router.put('/routing_machine_config/bulk_edit', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const { model, steps, machines, error } = parseBulkEdit(req.body);
    if (error) return res.status(400).json({ message: error });

    const wantsActive = machines.some((m) => m.is_active !== undefined);
    const wantsExtraJigs = machines.some((m) => (m.jig_ids?.length ?? 0) > 1);
    const withExtraJigs = await hasExtraJigTable();
    // ขอตั้งหลายจิ๊กแต่ยังไม่ได้สร้างตาราง = บอกไปตรง ๆ ดีกว่าเขียนแค่ตัวแรกแล้วเงียบ
    if (wantsExtraJigs && !withExtraJigs) {
      return res.status(503).json({
        message: 'ยังไม่ได้สร้างตาราง machine_config_jig ในฐานข้อมูล (คำสั่ง DDL อยู่ใน CHANGELOG.md) — ตั้งได้ครั้งละหนึ่งจิ๊กต่อเครื่องไปก่อน',
      });
    }
    // คอลัมน์เพิ่มด้วย DDL รันมือ — ไม่มีก็บอกไปตรง ๆ ดีกว่าเขียนทับเงียบ ๆ แล้วสวิตช์เด้งกลับ
    const hasActiveCol =
      (await query("SELECT COL_LENGTH('machine_config','is_active') AS c"))[0].c != null;
    // เวลาหยิบจับก็คอลัมน์ DDL รันมือ กติกาเดียวกัน — ส่งมาแต่ไม่มีคอลัมน์ = บอกไปตรง ๆ
    const wantsHandling = machines.some((m) => m.handling_time !== undefined);
    const withHandlingCol = await hasHandlingCol();
    if (wantsHandling && !withHandlingCol) {
      return res.status(503).json({
        message:
          'ยังไม่ได้เพิ่มคอลัมน์ machine_config.handling_time ในฐานข้อมูล (คำสั่ง DDL อยู่ใน CHANGELOG.md) — '
          + 'การแก้ช่อง "เวลาหยิบจับ" จึงยังบันทึกไม่ได้ ช่องอื่นแก้ได้ตามปกติ',
      });
    }
    if (wantsActive && !hasActiveCol) {
      return res.status(503).json({
        message:
          'ยังไม่ได้เพิ่มคอลัมน์ machine_config.is_active ในฐานข้อมูล (คำสั่ง DDL อยู่ใน CHANGELOG.md) — '
          + 'การแก้ช่อง "ใช้งาน" จึงยังบันทึกไม่ได้ ช่องอื่นแก้ได้ตามปกติ',
      });
    }

    // ทุก id ต้องเป็นของ model นี้จริง — ไม่งั้นตารางที่เปิดค้างไว้ของอีกโมเดลหนึ่งเขียนข้ามโมเดลได้
    const [stepRows, machineRows] = await Promise.all([
      query('SELECT id FROM routing_config WHERE model = @model', { model }),
      query(
        `SELECT id, flow_index, step_index${hasActiveCol ? ', is_active' : ''}
           FROM machine_config WHERE model = @model`,
        { model }
      ),
    ]);
    const stepIdSet = new Set(stepRows.map((r) => r.id));
    const machineIdSet = new Set(machineRows.map((r) => r.id));
    if (steps.some((s) => !stepIdSet.has(s.id)) || machines.some((m) => !machineIdSet.has(m.id))) {
      return res.status(409).json({
        message: 'มีรายการที่ไม่ได้อยู่ใน Model นี้แล้ว (ข้อมูลถูกแก้จากที่อื่นระหว่างที่เปิดหน้าค้างไว้) — กดรีเฟรชแล้วลองใหม่',
      });
    }

    // ⚠️ เช็คจากสถานะปลายทางของทั้งใบ ไม่ใช่ทีละแถว — ปิดสองเครื่องของขั้นเดียวกันในใบเดียว
    // จะรอดทั้งคู่ถ้ามองแยกกัน แล้วขั้นนั้นเหลือศูนย์เครื่อง (ดู findEmptiedSteps)
    if (wantsActive) {
      const emptied = findEmptiedSteps(machineRows, machines);
      if (emptied.length > 0) {
        const names = await query(
          'SELECT flow_index, step_index, step_name FROM routing_config WHERE model = @model',
          { model }
        );
        const nameOf = new Map(
          names.map((r) => [`${r.flow_index}|${r.step_index}`, r.step_name])
        );
        const list = emptied
          .map((g) => nameOf.get(`${g.flow_index}|${g.step_index}`) || `Flow ${g.flow_index} Step ${g.step_index}`)
          .join(', ');
        return res.status(400).json({
          message: `ปิดไม่ได้ — ขั้นตอนต่อไปนี้จะไม่เหลือเครื่องที่ใช้งานได้เลย: ${list} (แต่ละขั้นต้องมีอย่างน้อย 1 เครื่อง)`,
        });
      }
    }

    await transaction(async (t) => {
      for (const s of steps) {
        await t.query(
          `UPDATE routing_config SET step_name = @step_name, setup_group = @setup_group
            WHERE id = @id AND model = @model`,
          { step_name: s.step_name, setup_group: s.setup_group, id: s.id, model }
        );
      }
      for (const m of machines) {
        const params = {
          machine: m.machine,
          cycle_time: m.cycle_time,
          setup_time: m.setup_time,
          id: m.id,
          model,
        };
        let sets = 'machine = @machine, cycle_time = @cycle_time, setup_time = @setup_time';
        // ⚠️ ไม่แตะจิ๊กเลยถ้าไม่ได้ส่งมา — แถวที่ jig ว่างอยู่แล้วต้องว่างต่อไป
        // (การตั้งชื่อให้มันคือการถอดส่วนลด MINOR_SETUP ซึ่งเปลี่ยนผลการคำนวณแผน)
        if (m.jig_ids !== undefined) {
          sets += ', jig_id = @jig_id';
          params.jig_id = m.jig_ids[0];
        }
        if (m.is_active !== undefined) {
          sets += ', is_active = @is_active';
          params.is_active = m.is_active;
        }
        // ⚠️ ไม่แตะเวลาหยิบจับถ้าไม่ได้ส่งมา — เหตุผลเดียวกับจิ๊ก: แถวที่คนไม่ได้มาแก้ช่องนี้
        // ต้องคงค่าเดิม ไม่ใช่ถูกทับด้วย 0 จากหน้าจอที่ยังไม่มีคอลัมน์
        if (m.handling_time !== undefined) {
          sets += ', handling_time = @handling_time';
          params.handling_time = m.handling_time;
        }
        await t.query(`UPDATE machine_config SET ${sets} WHERE id = @id AND model = @model`, params);
        // จิ๊กเสริมเขียนใหม่ทั้งชุดของแถวนั้น (ตัวแรกไปอยู่ jig_id แล้ว)
        if (m.jig_ids !== undefined && withExtraJigs) {
          await replaceExtraJigs(t, m.id, m.jig_ids[0], m.jig_ids.slice(1));
        }
      }
    });

    res.json({
      message: `บันทึกแล้ว — ขั้นตอน ${steps.length} รายการ เครื่องจักร ${machines.length} รายการ`,
      steps: steps.length,
      machines: machines.length,
    });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// POST /api/routing_config/insert_step (L2672) — แทรก step เลื่อนที่เหลือ +1
// ================================================================
router.post('/routing_config/insert_step', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const { model, flow_index, step_index, step_name, setup_group, machine, cycle_time, setup_time, jig_id } =
      req.body;
    const withHandling = await hasHandlingCol();
    await transaction(async (t) => {
      const shift = { model, flow_index, step_index };
      await t.query(
        `UPDATE routing_config SET step_index = step_index + 1
         WHERE model = @model AND flow_index = @flow_index AND step_index >= @step_index`,
        shift
      );
      await t.query(
        `UPDATE machine_config SET step_index = step_index + 1
         WHERE model = @model AND flow_index = @flow_index AND step_index >= @step_index`,
        shift
      );
      await t.query(
        `INSERT INTO routing_config (model, flow_index, step_index, step_name, setup_group)
         VALUES (@model, @flow_index, @step_index, @step_name, @setup_group)`,
        { model, flow_index, step_index, step_name, setup_group }
      );
      await t.query(
        `INSERT INTO machine_config (model, flow_index, step_index, alternative_index, machine, cycle_time, setup_time, jig_id${withHandling ? ', handling_time' : ''})
         VALUES (@model, @flow_index, @step_index, 0, @machine, @cycle_time, @setup_time, @jig_id${withHandling ? ', @handling_time' : ''})`,
        {
          model, flow_index, step_index, machine, cycle_time, setup_time, jig_id,
          ...(withHandling ? { handling_time: handlingOr0(req.body.handling_time) } : {}),
        }
      );
    });
    res.json({ message: 'Step inserted successfully' });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// POST /api/routing_config/reorder — บันทึกลำดับ step/flow ที่จัดไว้ทั้งรุ่นในครั้งเดียว (ไม่มีต้นฉบับใน Python)
// body: { model, flows: [{ flow_index, steps: [{ step_index, step_name }] }], dry_run } — เลขเดิม เรียงตามลำดับใหม่
// แทน /routing_config/move ที่สลับทีละคู่และปล่อยให้จุดเริ่ม WIP ของ order ชี้ผิดขั้น:
// ตัวนี้ปรับ orders.wip_* ตามให้ใน transaction เดียวกัน (Korn อนุมัติ 2026-12-24) · dry_run = บอกว่ากระทบใบไหน
// ⚠️ insert_step / delete_flow / ลบ step ยังไม่ปรับ orders.wip_* เหมือนเดิม
// ================================================================
const values = (rows) => ({
  sql: rows.map((r, i) => `(${r.map((_, k) => `@v${i}_${k}`).join(', ')})`).join(', '),
  params: Object.fromEntries(rows.flatMap((r, i) => r.map((v, k) => [`v${i}_${k}`, v]))),
});

router.post('/routing_config/reorder', verifyToken, writeRoles, async (req, res) => {
  try {
    const parsed = parseReorder(req.body);
    if (!parsed.ok) return res.status(400).json({ message: parsed.error });
    const { model, flows } = parsed.value;
    const dryRun = req.body.dry_run === true;
    const hasLock = (await query("SELECT COL_LENGTH('orders','flow_locked') AS c"))[0].c != null;

    const result = await transaction(async (t) => {
      const plan = planReorder(flows, await t.query(
        'SELECT flow_index, step_index, step_name FROM routing_config WITH (UPDLOCK, HOLDLOCK) WHERE model = @model', { model }));
      if (!plan.ok) return { status: plan.stale ? 409 : 400, message: plan.error };

      const orders = await t.query(
        `SELECT id, batch, plan_mode, wip_flow_index, wip_start_step_index, wip_machine${hasLock ? ', flow_locked' : ''}
           FROM orders WHERE model = @model AND is_deleted != 1`, { model });
      const wip = orders.map((o) => ({ o, w: remapWip(o, plan.flowMap) })).filter((x) => x.w);
      // ใบที่ปิดแล้วก็ปรับเลขตาม (เผื่อเปิดกลับ) แต่ไม่ต้องรายงาน — ไม่อยู่ในแผน
      const changes = wip.filter(({ o }) => o.plan_mode !== 'COMPLETED')
        .map(({ o, w }) => ({ batch: o.batch, from_step: w.from_step, to_step: w.to_step, redo: w.redo }));
      if (dryRun) return { changes };

      // UPDATE เดียวต่อตาราง = สลับพร้อมกันทั้งชุด ไม่ต้องพักเลขชั่วคราว
      // routing_config กับ machine_config ต้องขยับพร้อมกัน ไม่งั้นเครื่องหลุดจาก step ของตัวเอง
      if (plan.stepMoves.length > 0) {
        const v = values(plan.stepMoves.map((m) => [m.flow, m.from, m.to]));
        for (const table of ['routing_config', 'machine_config']) {
          await t.query(`UPDATE x SET step_index = v.t FROM ${table} x JOIN (VALUES ${v.sql}) v(fl, f, t)
                           ON x.flow_index = v.fl AND x.step_index = v.f WHERE x.model = @model`, { model, ...v.params });
        }
      }
      if (plan.flowMoves.length > 0) {
        const v = values(plan.flowMoves.map((m) => [m.from, m.to]));
        for (const table of ['routing_config', 'machine_config']) {
          await t.query(`UPDATE x SET flow_index = v.t FROM ${table} x JOIN (VALUES ${v.sql}) v(f, t)
                           ON x.flow_index = v.f WHERE x.model = @model`, { model, ...v.params });
        }
      }
      for (const { o, w } of wip) {
        await t.query(
          `UPDATE orders SET wip_flow_index = @f, wip_start_step_index = @s
                  ${w.clear ? ', wip_finish_date = NULL, wip_machine = NULL' : ''}${hasLock && w.lock ? ', flow_locked = 1' : ''}
            WHERE id = @id`, { f: w.flow, s: w.start, id: o.id });
      }
      return { changes, saved: true };
    });

    if (result.status) return res.status(result.status).json({ message: result.message });
    if (result.saved) timestamps.markEdit();
    res.json({ message: 'บันทึกลำดับแล้ว', wip_changes: result.changes });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// POST /api/routing_config/add_flow (L3401) — เพิ่ม flow ใหม่ (dummy step "1ST")
// ================================================================
router.post('/routing_config/add_flow', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const { model, machine } = req.body;
    await transaction(async (t) => {
      const maxRows = await t.query(
        'SELECT MAX(flow_index) AS max_flow FROM routing_config WHERE model = @model',
        { model }
      );
      const maxFlow = maxRows[0]?.max_flow;
      const newFlow = maxFlow === null || maxFlow === undefined ? 0 : maxFlow + 1;
      // setup_group จาก flow เดิม (ORM .first() ไม่มี ORDER BY)
      const existing = await t.query('SELECT TOP 1 setup_group FROM routing_config WHERE model = @model', {
        model,
      });
      const setupGroup = existing.length ? existing[0].setup_group : model;
      await t.query(
        `INSERT INTO routing_config (model, flow_index, step_index, step_name, setup_group)
         VALUES (@model, @flow, 0, '1ST', @setup_group)`,
        { model, flow: newFlow, setup_group: setupGroup }
      );
      await t.query(
        `INSERT INTO machine_config (model, flow_index, step_index, alternative_index, machine, cycle_time, setup_time, jig_id)
         VALUES (@model, @flow, 0, 0, @machine, 1.0, 1.0, '1')`,
        { model, flow: newFlow, machine }
      );
    });
    res.json({ status: 'success', message: 'เพิ่ม Flow สำเร็จ' });
  } catch (err) {
    res.status(500).json({ message: `Database error: ${err.message}` });
  }
});

// ================================================================
// DELETE /api/routing_config/delete_flow (L3236) — ต้องมาก่อน /:item_id
// FIX: อ่านจาก query params (schema DeleteFlowRequest เดิมไม่ถูกใช้), coerce เอง
// ================================================================
router.delete('/routing_config/delete_flow', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const model = req.query.model;
    const flowIndex = parseInt(req.query.flow_index, 10);
    const isLastFlow = String(req.query.is_last_flow).toLowerCase() === 'true';
    const withExtraJigs = await hasExtraJigTable();
    await transaction(async (t) => {
      if (isLastFlow) {
        // เคส 1: flow สุดท้าย — เหลือ step 0 flow 0 อย่างเดียว
        await t.query(
          'DELETE FROM routing_config WHERE model = @model AND step_index > 0',
          { model }
        );
        // ⚠️ ลบตารางลูกก่อนเสมอ — ไม่มี FK จึงต้องล้างเอง ไม่งั้นเหลือแถวกำพร้า
        if (withExtraJigs) {
          await deleteExtraJigsWhere(
            t,
            'model = @model AND (step_index > 0 OR alternative_index > 0)',
            { model }
          );
        }
        await t.query(
          'DELETE FROM machine_config WHERE model = @model AND (step_index > 0 OR alternative_index > 0)',
          { model }
        );
        await t.query('UPDATE routing_config SET flow_index = 0 WHERE model = @model', { model });
        await t.query('UPDATE machine_config SET flow_index = 0 WHERE model = @model', { model });
      } else {
        // เคส 2: ลบ flow ทั้งก้อน แล้วขยับ flow ที่มากกว่า -1
        const p = { model, flow: flowIndex };
        await t.query('DELETE FROM routing_config WHERE model = @model AND flow_index = @flow', p);
        if (withExtraJigs) {
          await deleteExtraJigsWhere(t, 'model = @model AND flow_index = @flow', p);
        }
        await t.query('DELETE FROM machine_config WHERE model = @model AND flow_index = @flow', p);
        await t.query(
          'UPDATE routing_config SET flow_index = flow_index - 1 WHERE model = @model AND flow_index > @flow',
          p
        );
        await t.query(
          'UPDATE machine_config SET flow_index = flow_index - 1 WHERE model = @model AND flow_index > @flow',
          p
        );
      }
    });
    res.json({ status: 'success', message: `ลบ Flow ${flowIndex} และขยับลำดับสำเร็จ` });
  } catch (err) {
    res.status(500).json({ message: `Database error: ${err.message}` });
  }
});

// ================================================================
// PUT /api/routing_config/:item_id (L2609) — แก้ routing step
// ================================================================
router.put('/routing_config/:item_id', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const { flow_index, step_index, step_name, setup_group } = req.body;
    const count = await execute(
      `UPDATE routing_config
       SET flow_index = @flow_index, step_index = @step_index, step_name = @step_name, setup_group = @setup_group
       WHERE id = @id`,
      { flow_index, step_index, step_name, setup_group, id: parseInt(req.params.item_id, 10) }
    );
    if (count === 0) return res.status(404).json({ message: 'Not found' });
    res.json({ message: 'Routing updated successfully' });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// DELETE /api/routing_config/:item_id (L3306) — ลบ step + machine flow/step เดียวกัน + ขยับ step -1
// ================================================================
router.delete('/routing_config/:item_id', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const id = parseInt(req.params.item_id, 10);
    const rows = await query('SELECT model, flow_index, step_index FROM routing_config WHERE id = @id', {
      id,
    });
    if (rows.length === 0) return res.status(404).json({ message: 'Not found' });
    const { model, flow_index, step_index } = rows[0];
    const withExtraJigs = await hasExtraJigTable();
    await transaction(async (t) => {
      await t.query('DELETE FROM routing_config WHERE id = @id', { id });
      if (withExtraJigs) {
        await deleteExtraJigsWhere(
          t,
          'model = @model AND flow_index = @flow AND step_index = @step',
          { model, flow: flow_index, step: step_index }
        );
      }
      await t.query(
        'DELETE FROM machine_config WHERE model = @model AND flow_index = @flow AND step_index = @step',
        { model, flow: flow_index, step: step_index }
      );
      await t.query(
        `UPDATE routing_config SET step_index = step_index - 1
         WHERE model = @model AND flow_index = @flow AND step_index > @step`,
        { model, flow: flow_index, step: step_index }
      );
      await t.query(
        `UPDATE machine_config SET step_index = step_index - 1
         WHERE model = @model AND flow_index = @flow AND step_index > @step`,
        { model, flow: flow_index, step: step_index }
      );
    });
    res.json({ message: 'Deleted and sequences updated successfully' });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// PUT /api/machine_config/:item_id (L2623) — แก้ machine config
// ================================================================
router.put('/machine_config/:item_id', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const { flow_index, step_index, alternative_index, machine, cycle_time, setup_time, jig_id } = req.body;
    const withHandling = await hasHandlingCol();
    const count = await execute(
      `UPDATE machine_config
       SET flow_index = @flow_index, step_index = @step_index, alternative_index = @alternative_index,
           machine = @machine, cycle_time = @cycle_time, setup_time = @setup_time, jig_id = @jig_id${withHandling ? ', handling_time = @handling_time' : ''}
       WHERE id = @id`,
      {
        flow_index,
        step_index,
        alternative_index,
        machine,
        cycle_time,
        setup_time,
        jig_id,
        ...(withHandling ? { handling_time: handlingOr0(req.body.handling_time) } : {}),
        id: parseInt(req.params.item_id, 10),
      }
    );
    if (count === 0) return res.status(404).json({ message: 'Not found' });
    res.json({ message: 'Machine Config updated successfully' });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// PUT /api/machine_config/:item_id/active — เปิด/ปิด "เครื่องนี้ทำโมเดลนี้ไม่ได้ถาวร"
// ไม่มีต้นฉบับใน Python — เป็นทางแก้ที่ถูกต้องแทนการลบแถว (ลบแล้วเสีย cycle/setup/jig ที่ตั้งไว้
// และลบไม่ได้ถ้าเป็นเครื่องตัวสุดท้าย) ส่วนเครื่องเสียชั่วคราวยังใช้ calendar_config = 0 เหมือนเดิม
//
// แยกออกมาเป็น route ของตัวเอง ไม่รวมเข้า PUT /machine_config/:item_id เพราะไดอะล็อกแก้เครื่อง
// ไม่ได้ส่ง is_active มาด้วย — ถ้าใส่ไว้ในคำสั่งเดียวกัน การกดบันทึกธรรมดาจะเปิดเครื่องคืนเงียบ ๆ
// (สองเซกเมนต์ จึงไม่ชนกับ /:item_id)
// ================================================================
router.put('/machine_config/:item_id/active', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    // คอลัมน์เพิ่มด้วย DDL รันมือ — ไม่มีก็บอกไปตรง ๆ ดีกว่าปล่อย SQL error ดิบ
    const hasCol = (await query("SELECT COL_LENGTH('machine_config','is_active') AS c"))[0].c != null;
    if (!hasCol) {
      return res.status(503).json({
        message: 'ยังไม่ได้เพิ่มคอลัมน์ machine_config.is_active ในฐานข้อมูล (คำสั่ง DDL อยู่ใน CHANGELOG.md)',
      });
    }

    const id = parseInt(req.params.item_id, 10);
    const active = req.body && req.body.is_active ? 1 : 0;

    const rows = await query(
      'SELECT model, flow_index, step_index FROM machine_config WHERE id = @id',
      { id }
    );
    if (rows.length === 0) return res.status(404).json({ message: 'Not found' });
    const { model, flow_index, step_index } = rows[0];

    // ⚠️ ปิดเครื่องตัวสุดท้ายที่ยังเปิดอยู่ของ step ไม่ได้ — กลไกเดียวกับ guard ของ DELETE
    // ถ้าปล่อยให้ปิดครบ กลุ่มนั้นจะไม่มีแถวเหลือเลย findBlockedSteps (planBuilder.js) จึงไม่เห็น
    // และไม่มีคำเตือนใด ๆ ออกมา แล้ว step หลุดเข้า engine แบบไม่มีเครื่อง → ตกเป็น 'No Capacity'
    // ซึ่งคือการวินิจฉัยผิดทางที่ทั้งฟีเจอร์นี้ตั้งใจกำจัด — กันที่ปุ่มถูกกว่าไปไล่ทีหลัง
    if (active === 0) {
      const cnt = await query(
        `SELECT COUNT(*) AS c FROM machine_config
          WHERE model = @model AND flow_index = @flow AND step_index = @step
            AND ISNULL(is_active, 1) = 1 AND id <> @id`,
        { model, flow: flow_index, step: step_index, id }
      );
      if ((cnt[0]?.c ?? 0) === 0) {
        return res.status(400).json({
          message: 'ปิดไม่ได้ — เป็นเครื่องสุดท้ายที่ยังใช้งานได้ของขั้นตอนนี้ (ต้องมีอย่างน้อย 1 เครื่อง)',
        });
      }
    }

    await execute('UPDATE machine_config SET is_active = @active WHERE id = @id', { active, id });
    res.json({ message: active ? 'เปิดใช้งานเครื่องแล้ว' : 'ปิดใช้งานเครื่องแล้ว' });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// POST /api/machine_config/insert_alt (L2771) — เพิ่มเครื่องทางเลือก (alt = max+1)
// ================================================================
router.post('/machine_config/insert_alt', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const { model, flow_index, step_index, machine, cycle_time, setup_time, jig_id } = req.body;
    const withHandling = await hasHandlingCol();
    const maxRows = await query(
      `SELECT MAX(alternative_index) AS max_alt FROM machine_config
       WHERE model = @model AND flow_index = @flow_index AND step_index = @step_index`,
      { model, flow_index, step_index }
    );
    const maxAlt = maxRows[0]?.max_alt;
    const nextAlt = maxAlt === null || maxAlt === undefined ? 0 : maxAlt + 1;
    await execute(
      `INSERT INTO machine_config (model, flow_index, step_index, alternative_index, machine, cycle_time, setup_time, jig_id${withHandling ? ', handling_time' : ''})
       VALUES (@model, @flow_index, @step_index, @alt, @machine, @cycle_time, @setup_time, @jig_id${withHandling ? ', @handling_time' : ''})`,
      {
        model, flow_index, step_index, alt: nextAlt, machine, cycle_time, setup_time, jig_id,
        ...(withHandling ? { handling_time: handlingOr0(req.body.handling_time) } : {}),
      }
    );
    res.json({ message: 'Alternative machine inserted successfully', new_alt_index: nextAlt });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// DELETE /api/machine_config/:item_id (L2723) — guard เครื่องสุดท้าย + ขยับ alt -1
// ================================================================
router.delete('/machine_config/:item_id', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const id = parseInt(req.params.item_id, 10);
    const rows = await query(
      'SELECT model, flow_index, step_index, alternative_index FROM machine_config WHERE id = @id',
      { id }
    );
    if (rows.length === 0) return res.status(404).json({ message: 'Not found' });
    const { model, flow_index, step_index, alternative_index } = rows[0];
    // เหลือเครื่องเดียวในขั้นตอนนี้ → ห้ามลบ
    const cntRows = await query(
      `SELECT COUNT(*) AS c FROM machine_config
       WHERE model = @model AND flow_index = @flow AND step_index = @step`,
      { model, flow: flow_index, step: step_index }
    );
    if ((cntRows[0]?.c ?? 0) <= 1) {
      return res.status(400).json({ message: 'Cannot delete the last machine config for this step.' });
    }
    const withExtraJigs = await hasExtraJigTable();
    await transaction(async (t) => {
      if (withExtraJigs) {
        await t.query('DELETE FROM machine_config_jig WHERE machine_config_id = @id', { id });
      }
      await t.query('DELETE FROM machine_config WHERE id = @id', { id });
      await t.query(
        `UPDATE machine_config SET alternative_index = alternative_index - 1
         WHERE model = @model AND flow_index = @flow AND step_index = @step AND alternative_index > @alt`,
        { model, flow: flow_index, step: step_index, alt: alternative_index }
      );
    });
    res.json({ message: 'Deleted machine config and updated alt indices successfully' });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// PUT /api/product_master/update_setup/:model (L2642) — แก้ setup_group ทุกแถวของ model
// ================================================================
router.put('/product_master/update_setup/:model', verifyToken, writeRoles, markEditOnSuccess, async (req, res) => {
  try {
    const count = await execute(
      'UPDATE product_master SET setup_group = @setup WHERE model = @model',
      { setup: req.body.new_setup_group, model: req.params.model }
    );
    if (count === 0) {
      return res.status(404).json({ message: `Model '${req.params.model}' not found in product_master` });
    }
    res.json({ message: `Updated setup_group for model ${req.params.model} successfully` });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// GET /api/routing/missing-models (L3077) — model ที่ order flag missing แต่ไม่มีใน product_master
// ================================================================
router.get('/routing/missing-models', verifyToken, readRoles, async (req, res) => {
  try {
    // quirk เดิม (notin_): ถ้า product_master.model มี NULL แม้แถวเดียว NOT IN จะคืนว่าง — คง 1:1
    const rows = await query(
      `SELECT DISTINCT model, description FROM orders
       WHERE is_missing_routing = 1 AND is_deleted != 1
         AND model NOT IN (SELECT DISTINCT model FROM product_master)`
    );
    res.json(rows.map((m) => ({ model: m.model, description: m.description })));
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// GET /api/routing/recommend-copy/:model (L3124 ProductMaster) — แนะนำ model ตระกูลเดียวกันที่มี routing
// FIX: port เวอร์ชันเดียว (ตัด dead dup เวอร์ชัน OrderModel)
// ================================================================
router.get('/routing/recommend-copy/:model', verifyToken, readRoles, async (req, res) => {
  try {
    const modelName = req.params.model;
    const pmRows = await query('SELECT TOP 1 description FROM product_master WHERE model = @model', {
      model: modelName,
    });
    const targetDesc = pmRows.length ? String(pmRows[0].description ?? '').trim() : '';
    if (!pmRows.length || !targetDesc) {
      return res.json({ target_description: targetDesc, recommendations: [] });
    }
    const prefix = familyPrefix(targetDesc);
    // quirk เดิม: prefix ว่าง → LIKE '%' match ทุกแถว (ตรงกับ Python — ห้าม "แก้" โดยไม่ mark FIX)
    const existing = await query('SELECT DISTINCT model FROM routing_config');
    if (existing.length === 0) {
      return res.json({ target_description: targetDesc, recommendations: [] });
    }
    const similar = await query(
      `SELECT DISTINCT TOP 5 model, description FROM product_master
       WHERE description LIKE @prefix AND model != @model
         AND model IN (SELECT DISTINCT model FROM routing_config)`,
      { prefix: `${prefix}%`, model: modelName }
    );
    res.json({
      target_description: targetDesc,
      recommendations: similar.map((m) => ({ model: m.model, description: m.description })),
    });
  } catch (err) {
    sendError(req, res, err);
  }
});

// ================================================================
// GET /api/routing/search-master?keyword= (L3158) — ค้นหา model (ที่มี routing) จาก product_master
// ================================================================
router.get('/routing/search-master', verifyToken, readRoles, async (req, res) => {
  try {
    const keyword = req.query.keyword;
    if (!keyword) return res.json([]);
    const existing = await query('SELECT DISTINCT model FROM routing_config');
    if (existing.length === 0) return res.json([]);
    const rows = await query(
      `SELECT DISTINCT TOP 10 model, description FROM product_master
       WHERE (model LIKE @kw OR description LIKE @kw)
         AND model IN (SELECT DISTINCT model FROM routing_config)`,
      { kw: `%${keyword}%` }
    );
    res.json(rows.map((m) => ({ model: m.model, description: m.description })));
  } catch (err) {
    sendError(req, res, err);
  }
});

module.exports = router;
