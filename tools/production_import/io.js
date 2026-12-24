// tools/production_import/io.js — อ่านไฟล์/argument ที่ทั้งสองขั้นใช้ร่วมกัน
'use strict';
const fs = require('fs');
const path = require('path');

const CWD = process.cwd(); // จำไว้ก่อน — ขั้นที่ 2 chdir ไป backend เพื่อให้ dotenv เจอ .env
const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data', 'production_result');
const loadXlsx = () => require(path.join(ROOT, 'backend', 'node_modules', 'xlsx'));

const parseArgs = (argv = process.argv.slice(2)) => Object.fromEntries(argv.map((a) => {
  const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
  if (!m) throw new Error(`ไม่รู้จัก argument: ${a}`);
  return [m[1], m[2] ?? true];
}));
const xlsxPath = (args) => path.resolve(CWD, args.xlsx || path.join(DATA, 'MSE DAILY PRO DASHBOARD.xlsx'));
const outDir = (args) => {
  const d = path.resolve(CWD, args.out || path.join(DATA, 'out'));
  fs.mkdirSync(d, { recursive: true });
  return d;
};
function readMatrix(file) {
  const X = loadXlsx();
  const wb = X.readFile(file);
  const ws = wb.Sheets.DAILY_REPORT || wb.Sheets[wb.SheetNames[0]];
  return X.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
}
// sheets: [{ name, header: [], rows: [[]] }]
function writeXlsx(file, sheets) {
  const X = loadXlsx();
  const wb = X.utils.book_new();
  for (const s of sheets) {
    const ws = X.utils.aoa_to_sheet([s.header, ...s.rows]);
    ws['!cols'] = s.header.map((h, i) => ({ wch: Math.min(50, Math.max(String(h).length, ...s.rows.map((r) => String(r[i] ?? '').length)) + 2) }));
    X.utils.book_append_sheet(wb, ws, s.name);
  }
  X.writeFile(wb, file);
}
const readEnvFile = (file) => Object.fromEntries(
  fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l)).filter(Boolean)
    .map((m) => [m[1], m[2].trim().replace(/^(['"])(.*)\1$/, '$2')])
);
const stamp = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');

module.exports = { CWD, ROOT, parseArgs, xlsxPath, outDir, readMatrix, writeXlsx, readEnvFile, stamp };
