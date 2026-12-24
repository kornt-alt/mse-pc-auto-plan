#!/usr/bin/env node
// ขั้นที่ 1 — ดึง Order จาก SAP ทีละ C/O ตามไฟล์ยอดผลิต แล้วเก็บเป็น JSON (ไม่แตะ DB)
// รันบนเครื่องที่เข้า web11 ได้ (เครื่อง client ในโรงงาน — server อยู่ DMZ เข้าไม่ได้)
//
//   node tools/production_import/fetchSap.js                ดึงใหม่ทั้งหมด
//   node tools/production_import/fetchSap.js --only-failed  ดึงซ้ำเฉพาะใบที่รอบก่อน error
//     --xlsx=<path>  --out=<โฟลเดอร์>  --concurrency=4
// URL/token อ่านจาก frontend/.env (REACT_APP_HANA_URL, _TOKEN, _DEFAULT_PLANT) · token ไม่ถูกเขียนลงไฟล์ใด ๆ
// ผลลัพธ์: out/sap_orders.json (ใช้ในขั้นที่ 2) + out/report_1_sap.md
'use strict';

const { spawnSync } = require('child_process');
// ใช้ root CA ของ Windows (cert ภายในโรงงาน) — ไม่ปิดการตรวจ cert
const CA_FLAG = '--use-system-ca';
if (require.main === module && !process.execArgv.includes(CA_FLAG) && process.allowedNodeEnvironmentFlags.has(CA_FLAG)) {
  const r = spawnSync(process.execPath, [CA_FLAG, __filename, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const fs = require('fs');
const path = require('path');
const L = require('../../backend/utils/productionImport');
const io = require('./io');

const TIMEOUT_MS = 60000;
const STOP_AFTER = 5; // error ติดกันเท่านี้ = ปลายทางล่ม/token ผิด หยุดเลย ไม่ยิงต่ออีก 300 ครั้ง

const describe = (err) => {
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return 'TIMEOUT: ไม่ตอบใน 60 วินาที';
  const c = err.cause;
  return c ? `${c.code || c.name || ''}: ${c.message || err.message}` : err.message;
};

async function fetchOne(base, plant, token, co) {
  const url = `${base}/plant=${encodeURIComponent(plant)}/orderNoFrom=${co}/orderNoTo=${co}`;
  try {
    const res = await fetch(url, { headers: { 'X-Hana-Token': token }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await res.text();
    if (!res.ok) return { status: 'error', error: `HTTP ${res.status}: ${text.slice(0, 200).replace(/\s+/g, ' ')}` };
    if (!text.trim()) return { status: 'empty', rows: [] };
    let json;
    try { json = JSON.parse(text); } catch { return { status: 'error', error: `ไม่ใช่ JSON: ${text.slice(0, 200).replace(/\s+/g, ' ')}` }; }
    const inner = Array.isArray(json) ? json : json?.Data ?? json?.data ?? json?.items ?? json?.value ?? json;
    const rows = Array.isArray(inner) ? inner : inner && typeof inner === 'object' && Object.keys(inner).length ? [inner] : [];
    return { status: rows.length ? 'ok' : 'empty', rows };
  } catch (err) {
    return { status: 'error', error: describe(err) };
  }
}

const HINTS = [
  [/ENOTFOUND|EAI_AGAIN/, 'หา host ไม่เจอ — เครื่องนี้ไม่ได้อยู่ในเครือข่ายที่เห็น web11'],
  [/CERT|SELF_SIGNED|ISSUER|UNABLE_TO/i, `ไม่เชื่อ cert ภายใน — ต้องลง root CA ใน Windows และใช้ Node ที่รองรับ ${CA_FLAG} (22.15+ / 24+) หรือตั้ง NODE_EXTRA_CA_CERTS=<ไฟล์ .pem>`],
  [/HTTP 40[13]/, 'token หมดอายุหรือไม่ถูกต้อง — ขอใหม่แล้วใส่ REACT_APP_HANA_TOKEN'],
  [/ECONNREFUSED|TIMEOUT|ETIMEDOUT/, 'ปลายทางไม่ตอบ — ลองใหม่ หรือเช็คว่าเปิด URL นี้ในเบราว์เซอร์ได้ไหม'],
];

async function main() {
  const args = io.parseArgs();
  const outDir = io.outDir(args);
  const file = path.join(outDir, 'sap_orders.json');
  const md = [`# รายงานขั้นที่ 1: ดึง Order จาก SAP`, '', `- เวลา: ${io.stamp()} · Node ${process.version} · system CA: ${process.execArgv.includes(CA_FLAG) ? 'ใช้' : 'Node รุ่นนี้ไม่รองรับ'}`];
  let code = 0;
  try {
    const env = io.readEnvFile(path.join(io.ROOT, 'frontend', '.env'));
    const base = L.str(env.REACT_APP_HANA_URL || env.REACT_APP_HANA_BASE_URL).replace(/\/+$/, '');
    const token = L.str(env.REACT_APP_HANA_TOKEN);
    const plant = args.plant || L.str(env.REACT_APP_HANA_DEFAULT_PLANT) || 'LB69';
    if (!base || !token) throw new Error('frontend/.env ไม่มี REACT_APP_HANA_URL หรือ REACT_APP_HANA_TOKEN');
    const xlsx = io.xlsxPath(args);
    const all = L.distinctCo(L.parseSheet(io.readMatrix(xlsx)));
    const wanted = all.filter((c) => L.SAP_CO.test(c));
    md.push(`- ไฟล์: ${path.basename(xlsx)} · C/O ${all.length} ใบ · เลข SAP 10 หลัก ${wanted.length} ใบ (ที่เหลือไม่ยิง)`, `- URL: ${base}/plant=${plant}/orderNoFrom={C/O}/orderNoTo={C/O}`);

    const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).results : {};
    const results = {};
    let todo = wanted;
    if (args['only-failed']) {
      for (const c of wanted) if (old[c] && old[c].status !== 'error') results[c] = old[c];
      todo = wanted.filter((c) => !results[c]);
    }
    let next = 0; let streak = 0; let stopped = false;
    const worker = async () => {
      while (next < todo.length && !stopped) {
        const co = todo[next]; next += 1;
        const r = await fetchOne(base, plant, token, co);
        results[co] = r;
        streak = r.status === 'error' ? streak + 1 : 0;
        if (streak >= STOP_AFTER) stopped = true;
        const n = Object.keys(results).length;
        if (n % 25 === 0) console.log(`  ${n}/${wanted.length}`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, Math.max(1, Number(args.concurrency) || 4)) }, worker));

    const by = (s) => Object.keys(results).filter((c) => results[c].status === s);
    const errors = by('error');
    const notTried = wanted.filter((c) => !results[c]);
    // ยิงไม่สำเร็จเลย = อย่าทับไฟล์ดีของรอบก่อน
    if (by('ok').length + by('empty').length > 0) {
      fs.writeFileSync(file, JSON.stringify({ fetchedAt: io.stamp(), results }, null, 1));
      md.push(`- เขียน ${path.basename(file)} แล้ว`);
    } else md.push('- **ไม่ได้เขียน sap_orders.json** (ไม่มีใบไหนสำเร็จ — ไฟล์รอบก่อนถ้ามียังอยู่)');

    md.push('', '## ผล', `- เจอ ${by('ok').length} · ไม่พบใน SAP ${by('empty').length} · error ${errors.length} · ยังไม่ได้ยิง ${notTried.length}${stopped ? ` (หยุดเพราะ error ติดกัน ${STOP_AFTER} ครั้ง)` : ''}`);
    if (by('empty').length) md.push(`- ไม่พบ: ${by('empty').join(', ')}`);
    if (errors.length) {
      code = 1;
      const kinds = new Map();
      for (const c of errors) kinds.set(results[c].error, [...(kinds.get(results[c].error) || []), c]);
      md.push('', '## Error');
      for (const [e, cs] of kinds) {
        const hint = HINTS.find(([re]) => re.test(e));
        md.push(`- \`${e}\` × ${cs.length} (${cs.slice(0, 10).join(', ')})${hint ? ` → ${hint[1]}` : ''}`);
      }
    }
    const sample = by('ok')[0];
    if (sample) {
      const rows = results[sample].rows;
      const need = ['OrderNumber', 'MaterialDescription', 'TotalOrderQuantity', 'BasicFinishDate', 'GRQtyForOrderItem', 'ComponentMaterial', 'ComponentMaterialDescription'];
      const lacking = need.filter((k) => !(k in rows[0]));
      md.push('', `## ตัวอย่าง payload (${sample}, ${rows.length} แถว)`, `- field ทั้งหมด: ${Object.keys(rows[0]).join(', ')}`,
        `- field ที่ใช้แต่ไม่มี: ${lacking.length ? `**${lacking.join(', ')}**` : 'ไม่มี (ครบ)'}`, '', '```json', JSON.stringify(rows[0], null, 1), '```');
    }
  } catch (err) {
    code = 1;
    md.push('', '## พังกลางทาง', '```', err.stack || String(err), '```');
  }
  const report = path.join(outDir, 'report_1_sap.md');
  fs.writeFileSync(report, `${md.join('\n')}\n`);
  console.log(md.filter((l) => l.startsWith('- ') && !l.startsWith('- field')).join('\n'));
  console.log(`\n${code ? '❌' : '✅'} รายงาน: ${report}`);
  return code;
}

if (require.main === module) main().then((c) => { process.exitCode = c; });
