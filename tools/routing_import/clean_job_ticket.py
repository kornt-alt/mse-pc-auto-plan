"""clean_job_ticket.py — แปลง Job ticket sheet (ชีท 'd (2)') เป็นไฟล์ import ของ MSE Auto Plan

    python tools/routing_import/clean_job_ticket.py \
        --xlsm "data/rounting_update/Job ticket sheet update_Rev.A.xlsm" \
        --db data/machine_config.json \
        --out data/rounting_update/out

ได้ 3 ไฟล์:
  routing_import.xlsx   → หน้า Import แถว "Routing"         (Model, FlowIndex, StepIndex, StepName, SetupGroup)
  machines_import.xlsx  → หน้า Import แถว "Machine Config"  (คอลัมน์ตาม TEMPLATE_SPECS.machines เป๊ะ)
  report.xlsx           → สิ่งที่ถูกตัด / เดา / ต้องตรวจ — อ่านก่อนอัปโหลดทุกครั้ง

หัวคอลัมน์ต้องตรง case กับ frontend/src/utils/importTemplates.js (TEMPLATE_SPECS) และ
backend/routes/uploads.js — ผิด case = import ได้ค่าว่างแบบเงียบ ๆ

ลอกแนวคิดจาก D:\\SCRIPT\\MSE\\ROUTING\\clean_routing.ipynb (washer cell) แต่ชีท 'd (2)' ผ่านการ map
ชื่อเครื่องตามชีท 'check process' มาแล้ว (แถว "ไม่เอา" ไม่อยู่ในชีทนี้แล้ว) สคริปต์นี้จึงทำเฉพาะส่วนที่เหลือ

การตัดสินใจของ Korn (2026-12-22) — แก้ค่าได้ที่ส่วน CONFIG ด้านล่าง แล้วรันใหม่:
  - HEAT(M.S.E) = เครื่องเดียวกับ HEAT-TREATMENT ใน DB → รวมชื่อ
  - DEBURR / MARKING / INSPEC แยกเป็นเครื่องของตัวเอง (ไม่รวมเป็น DEBURR-MARK-INSPEC)
  - ขั้นที่เป็น lead time (วัน/ชั่วโมง) → day-unit: CycleTime = จำนวนวัน และต้องเพิ่ม keyword
    ใน SCHED_DAY_UNIT_KEYWORDS ของ backend/.env (สคริปต์พิมพ์รายการให้)
    ⚠️ engine ตัดเศษวันทิ้ง (Math.trunc) — ค่าต่ำกว่า 1 วันจะกลายเป็น 0 = เสร็จในวันเดียว
  - OQC = 3 วัน (ตาม DB รุ่นเดิม) · เครื่องจักร NL/MC/CM/SG: Setup 90, Handling 5 (ตาม DB รุ่นเดิม)
  - แถวแปลก (MC, IQC, SALE, Macha Part 2) → ตัดทิ้งทั้งหมดแล้วรายงาน
"""
import argparse
import difflib
import json
import re
import sys
from pathlib import Path

import pandas as pd

# ============================== CONFIG ==============================

MACHINE_RENAME = {'HEAT(M.S.E)': 'HEAT-TREATMENT'}

# ตัดทิ้ง (เทียบแบบ upper) — ถ้าทั้ง step เหลือเครื่องว่าง ตัดทั้ง step
DROP_MACHINES = {'MC', 'IQC', 'SALE', 'MACHA PART 2', 'MECHA PART 2'}

# BLACKENING แตกเป็น 2 ทางเลือก ชื่อ + CT (วัน) ตามที่มีใน DB อยู่แล้ว
BLACKENING_SPLIT = [('BLACKENING C.C.S', 7), ('BLACKENING MSE', 15)]

# lead time (วัน) ของขั้นที่เป็น day-unit — ที่มา: ชีท check process
DAY_UNIT_CT = {
    'HEAT-TREATMENT': 1,        # check: 1 วัน (heat deep-plan ใช้รอบรถแทน CT อยู่แล้ว)
    'WASH': 1,                  # 1 วัน
    'MARKING': 0.5,             # 12 ชั่วโมง → engine ปัดเหลือ 0
    'TEMPERING': round(14 / 24, 4),  # 14 ชั่วโมง → engine ปัดเหลือ 0
    'SANDBLAST': 1,             # 1 วัน
    'MILLING': 7,               # 7 วัน
    'INSPEC': 3,                # 3 วัน
    'OQC': 3,                   # Korn เลือก 3 วัน (check เขียนทั้ง 12 ชม. และ 3 วัน)
    'BARRELL': round(60 / 1440, 4),  # 60 นาที → engine ปัดเหลือ 0
}
COAT_DEFAULT_DAYS = 3           # COAT ที่ comment ไม่ตรงตาราง COAT CONDITION
OUTSOURCE_DEFAULT_DAYS = 7      # OUTSOURCE ที่ไม่มี CT เป็นจำนวนวันเต็ม

# keyword ที่ต้องมีใน SCHED_DAY_UNIT_KEYWORDS ให้ขั้นข้างบนถูกนับเป็นวัน (HEAT มี override ในตัว)
NEEDED_DAY_KEYWORDS = ['WASH', 'MARKING', 'TEMPERING', 'SANDBLAST', 'MILLING', 'INSPEC', 'COAT',
                       'BARRELL', 'OQC', 'OUTSOURCE', 'BLACKENING C.C.S', 'BLACKENING MSE']

MACHINING_RE = re.compile(r'^(NL|MC|CM|SG)\d+$')
MACHINING_SETUP, MACHINING_HANDLING, MACHINING_DEFAULT_CT = 90, 5, 10
DEBURR_DEFAULT_CT = 10          # DEBURR เป็นนาที/ชิ้น (ไม่ใช่ day-unit) setup/handling = 0

FLOW_MAP = {'1ST': 0, '2ND': 1, '3RD': 2, '4TH': 3, '5TH': 4, '6TH': 5}

ROUTING_COLUMNS = ['Model', 'FlowIndex', 'StepIndex', 'StepName', 'SetupGroup']
MACHINE_COLUMNS = ['Model', 'FlowIndex', 'StepIndex', 'AlternativeIndex', 'Machine', 'Comments',
                   'CycleTime', 'HandlingTime', 'SetupTime', 'JigID']

# ====================================================================


def s(v):
    """cell → string ที่ strip แล้ว ('' ถ้าว่าง)"""
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return ''
    return str(v).strip()


def num(v):
    try:
        f = float(v)
        return None if pd.isna(f) else f
    except (TypeError, ValueError):
        return None


def load_coat_table(df):
    """ชีท COAT CONDITION → [(ข้อความ comment, วัน)]"""
    out = []
    for _, r in df.iterrows():
        text, days = s(r.iloc[0]), num(r.iloc[2])
        if text and days is not None and text != 'Comment 1':
            out.append((text.upper(), days))
    return out


def load_cycle_time_all(df):
    """ชีท CycleTimeAll (CT master ตามชีท 'วิธีการ update') → lookup 2 ระดับ
    คอลัมน์: B = เครื่อง, F = CT (นาที/ชิ้น), G = Model, H = step (มีบางแถว)
    คืน (by_step {(model,machine,step): ct}, by_mc {(model,machine): [ct,...]})"""
    by_step, by_mc = {}, {}
    for _, r in df.iterrows():
        machine, model, ct = s(r.iloc[1]).upper(), s(r.iloc[6]), num(r.iloc[5])
        if not machine or not model or ct is None or ct <= 0:
            continue
        step = s(r.iloc[7]).upper()
        if step:
            by_step[(model, machine, step)] = ct
        by_mc.setdefault((model, machine), []).append(ct)
    return by_step, by_mc


# ชีทใน Cycle time of MSE.xlsx ที่ไม่ใช่ CT นาที/ชิ้นของเครื่อง (Blackening = ข้อความ, Barrel = ใช้ day-unit แทน)
MSE_CT_SKIP_SHEETS = {'TOOL MANUAL', 'SUM ALL', 'SHEET1', 'BLACKENING', 'BARREL'}


def load_mse_cycle_time(path):
    """D:\\SCRIPT\\MSE\\ROUTING\\Cycle time of MSE.xlsx — ชีทละเครื่อง (ชื่อชีท = เครื่อง, ตัดช่องว่าง/จุดท้าย)
    คอลัมน์ต่างกันตามชีท: Drawing No. | Dwg.no. = Model, Step (มีบางชีท), STD TIME(MIN) | Cycle time = CT"""
    by_step, by_mc = {}, {}
    xls = pd.ExcelFile(path)
    for sh in xls.sheet_names:
        machine = sh.strip().rstrip('.').strip().upper()
        if machine in MSE_CT_SKIP_SHEETS:
            continue
        df = pd.read_excel(xls, sheet_name=sh, skiprows=1)
        # เทียบชื่อคอลัมน์แบบตัดช่องว่างทั้งหมด — MC3/MC7/MC8 เขียน 'STD TIME (MIN)' ชีทอื่น 'STD TIME(MIN)'
        cols = {re.sub(r'\s+', '', str(c)).upper(): c for c in df.columns}
        dcol = cols.get('DRAWINGNO.') or cols.get('DWG.NO.')
        ccol = cols.get('STDTIME(MIN)') or cols.get('CYCLETIME')
        scol = cols.get('STEP')
        if dcol is None or ccol is None:
            print(f'  ข้ามชีท {sh!r} ใน Cycle time of MSE (ไม่เจอคอลัมน์ Drawing/CT)')
            continue
        for _, r in df.iterrows():
            model, ct = s(r[dcol]), num(r[ccol])
            if not model or ct is None or ct <= 0:
                continue
            step = s(r[scol]).upper() if scol is not None else ''
            if step:
                by_step[(model, machine, step)] = ct
            by_mc.setdefault((model, machine), []).append(ct)
    return by_step, by_mc


def lookup_ct(model, machine, step, by_step, by_mc, label):
    """step ตรงก่อน; ไม่มี step → ใช้ได้เฉพาะเมื่อ (model, เครื่อง) มีค่าเดียว (หลายค่า = ไม่รู้ว่า step ไหน)"""
    hit = by_step.get((model, machine.upper(), step.upper()))
    if hit is not None:
        return hit, f'{label} (ตรง step)'
    vals = set(by_mc.get((model, machine.upper()), []))
    if len(vals) == 1:
        return vals.pop(), label
    return None, None


def coat_days(comment, table):
    c = comment.upper()
    if not c:
        return None
    for text, days in table:           # ตรงทั้งข้อความก่อน
        if c == text:
            return days
    hits = [days for text, days in table if text in c or c in text]
    return max(hits) if hits else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--xlsm', required=True)
    ap.add_argument('--db', required=True, help='data/machine_config.json จาก db:export')
    ap.add_argument('--out', required=True)
    ap.add_argument('--mse-ct', default=r'D:\SCRIPT\MSE\ROUTING\Cycle time of MSE.xlsx',
                    help='CT master ชีทละเครื่อง (STD TIME ทับ CT ใน d (2))')
    a = ap.parse_args()

    print('อ่าน Excel (ไฟล์ใหญ่ ใช้เวลาสักพัก)...')
    sheets = pd.read_excel(a.xlsm, sheet_name=['d (2)', 'COAT CONDITION', 'CycleTimeAll'], header=None,
                           engine='openpyxl')
    raw = sheets['d (2)']
    raw.columns = [s(c) for c in raw.iloc[0]]
    raw = raw.iloc[1:].reset_index(drop=True)
    coat_table = load_coat_table(sheets['COAT CONDITION'])
    cta_step, cta_mc = load_cycle_time_all(sheets['CycleTimeAll'])
    print('อ่าน Cycle time of MSE...')
    mse_step, mse_mc = load_mse_cycle_time(a.mse_ct)
    ct_source = {'MSE (ตรง step)': 0, 'MSE': 0, 'd (2)': 0, 'CycleTimeAll (ตรง step)': 0, 'CycleTimeAll': 0,
                 'default': 0}
    mse_overrides = []

    mcols = [f'Machine{i}' for i in range(1, 8)]
    ccols = [f'Comment {i}' for i in range(1, 7)]

    db = json.loads(Path(a.db).read_text(encoding='utf-8'))
    db_machines = sorted({r[db['columns'].index('machine')] for r in db['rows']})
    db_models = {r[db['columns'].index('model')] for r in db['rows']}

    dropped, flow_notes, ct_notes, seq_notes = [], [], [], []
    steps = []  # (model, flow, step_name, [(machine, ct, setup, handling)], comments, src_row)

    last_flow = {}
    for i, r in raw.iterrows():
        model = s(r.get('ItemCode'))
        if not model:
            continue
        src = i + 2  # แถวใน Excel (หัวตาราง = แถว 1)

        # ---- FlowIndex: Process? (1ST..) ; ช่องเป็นหมายเหตุ/ว่าง → ใช้ flow ของแถวก่อนหน้าในรุ่นเดียวกัน
        p = s(r.get('Process?')).upper()
        if p in FLOW_MAP:
            flow = FLOW_MAP[p]
        else:
            flow = last_flow.get(model, 0)
            flow_notes.append({'แถว Excel': src, 'Model': model, 'Process? เดิม': s(r.get('Process?')),
                               'ใช้ FlowIndex': flow})
        last_flow[model] = flow

        comments = ', '.join(x for x in (s(r.get(c)) for c in ccols) if x)

        # ---- เครื่อง: map ชื่อ, ตัดที่ไม่เอา, กันซ้ำ
        machines = []
        for c in mcols:
            m = s(r.get(c))
            if not m:
                continue
            m = MACHINE_RENAME.get(m, m)
            if m.upper() in DROP_MACHINES:
                dropped.append({'แถว Excel': src, 'Model': model, 'เครื่องที่ตัด': m, 'คอลัมน์': c,
                                'Sequence': s(r.get('Sequence')), 'Comment': comments})
                continue
            if m not in machines:
                machines.append(m)
        if not machines:
            if dropped and dropped[-1]['แถว Excel'] == src:
                dropped[-1]['หมายเหตุ'] = 'ตัดทั้ง step (ไม่เหลือเครื่อง)'
            continue

        # ---- StepName: Sequence = 'NO'/ว่าง → ชื่อเครื่อง (BLACKENING ใช้ชื่อขั้นกลาง)
        seq = s(r.get('Sequence'))
        if seq.upper() in ('', 'NO'):
            step_name = 'BLACKENING' if machines[0].upper() == 'BLACKENING' else machines[0]
            if seq == '':
                seq_notes.append({'แถว Excel': src, 'Model': model, 'ปัญหา': 'Sequence ว่าง → ใช้ชื่อเครื่อง',
                                  'StepName': step_name})
        else:
            step_name = seq
            if not re.fullmatch(r'\d(ST|ND|RD|TH)([-/]\d(ST|ND|RD|TH))?', seq.upper()) or seq.upper() == '2RD':
                seq_notes.append({'แถว Excel': src, 'Model': model, 'ปัญหา': 'Sequence รูปแปลก (ใช้ตามไฟล์)',
                                  'StepName': step_name})

        file_ct = num(r.get('Cycle time'))
        alts = []
        for m in machines:
            mu = m.upper()
            if mu == 'BLACKENING':
                for name, days in BLACKENING_SPLIT:
                    alts.append((name, days, 0, 0))
                continue
            if MACHINING_RE.match(mu):
                # ลำดับ: Cycle time of MSE (STD TIME ทับเสมอ แบบ notebook เดิม) → d (2) → CycleTimeAll → default
                ct, src_name = lookup_ct(model, m, step_name, mse_step, mse_mc, 'MSE')
                if ct is not None and file_ct and file_ct > 0 and abs(ct - file_ct) > 1e-9:
                    mse_overrides.append({'แถว Excel': src, 'Model': model, 'Step': step_name, 'Machine': m,
                                          'CT ใน d (2)': file_ct, 'CT ที่ใช้ (MSE)': ct})
                if ct is None:
                    ct, src_name = (file_ct, 'd (2)') if file_ct and file_ct > 0 else \
                        lookup_ct(model, m, step_name, cta_step, cta_mc, 'CycleTimeAll')
                if ct is not None:
                    ct_source[src_name] += 1
                else:
                    ct_source['default'] += 1
                    ct = MACHINING_DEFAULT_CT
                    ct_notes.append({'แถว Excel': src, 'Model': model, 'Step': step_name, 'Machine': m,
                                     'ปัญหา': f'ไม่มี CT → ใช้ {MACHINING_DEFAULT_CT} นาที/ชิ้น'})
                alts.append((m, ct, MACHINING_SETUP, MACHINING_HANDLING))
            elif mu == 'COAT':
                d = coat_days(comments, coat_table)
                if d is None:
                    d = COAT_DEFAULT_DAYS
                    ct_notes.append({'แถว Excel': src, 'Model': model, 'Step': step_name, 'Machine': m,
                                     'ปัญหา': f'comment ไม่ตรงตาราง COAT CONDITION → {COAT_DEFAULT_DAYS} วัน',
                                     'Comment': comments})
                alts.append((m, d, 0, 0))
            elif mu == 'OUTSOURCE':
                if file_ct is not None and file_ct > 0 and float(file_ct).is_integer():
                    d = file_ct
                    ct_notes.append({'แถว Excel': src, 'Model': model, 'Step': step_name, 'Machine': m,
                                     'ปัญหา': f'ใช้ CT ในไฟล์ {file_ct:g} เป็นจำนวนวัน — ตรวจด้วย'})
                else:
                    d = OUTSOURCE_DEFAULT_DAYS
                    if file_ct is not None:
                        ct_notes.append({'แถว Excel': src, 'Model': model, 'Step': step_name, 'Machine': m,
                                         'ปัญหา': f'CT ในไฟล์ {file_ct:g} ไม่ใช่วันเต็ม → {OUTSOURCE_DEFAULT_DAYS} วัน'})
                alts.append((m, d, 0, 0))
            elif mu in DAY_UNIT_CT:
                alts.append((m, DAY_UNIT_CT[mu], 0, 0))
            elif mu == 'DEBURR':
                ct = file_ct if file_ct and file_ct > 0 else DEBURR_DEFAULT_CT
                alts.append((m, ct, 0, 0))
            else:
                ct = file_ct if file_ct and file_ct > 0 else MACHINING_DEFAULT_CT
                ct_notes.append({'แถว Excel': src, 'Model': model, 'Step': step_name, 'Machine': m,
                                 'ปัญหา': f'เครื่องไม่อยู่ในกลุ่มที่รู้จัก → CT {ct:g} นาที, setup 0'})
                alts.append((m, ct, 0, 0))
        steps.append((model, flow, step_name, alts, comments))

    # ---- StepIndex เรียงตามลำดับแถวในไฟล์ ภายใน (model, flow) — นับหลังตัดแล้ว
    routing, machines_out, counter = [], [], {}
    for model, flow, step_name, alts, comments in steps:
        k = (model, flow)
        idx = counter.get(k, 0)
        counter[k] = idx + 1
        routing.append({'Model': model, 'FlowIndex': flow, 'StepIndex': idx, 'StepName': step_name, 'SetupGroup': ''})
        for ai, (m, ct, setup, handling) in enumerate(alts):
            machines_out.append({'Model': model, 'FlowIndex': flow, 'StepIndex': idx, 'AlternativeIndex': ai,
                                 'Machine': m, 'Comments': comments, 'CycleTime': round(float(ct), 4),
                                 'HandlingTime': handling, 'SetupTime': setup, 'JigID': '-'})

    routing_df = pd.DataFrame(routing, columns=ROUTING_COLUMNS)
    machines_df = pd.DataFrame(machines_out, columns=MACHINE_COLUMNS)

    # ---- ตรวจชื่อเครื่องเทียบกับ DB
    name_rows = []
    for m, n in machines_df['Machine'].value_counts().items():
        in_db = m in db_machines
        close = [] if in_db else difflib.get_close_matches(m.upper(), [x.upper() for x in db_machines], n=3, cutoff=0.5)
        contains = [x for x in db_machines if not in_db and (m.upper() in x.upper() or x.upper() in m.upper())]
        cand = list(dict.fromkeys([x for x in db_machines if x.upper() in close] + contains))
        name_rows.append({'Machine (ไฟล์ใหม่)': m, 'จำนวนแถว': n, 'มีใน DB แล้ว': 'ใช่' if in_db else '',
                          'ชื่อใน DB ที่คล้าย': ', '.join(cand),
                          'day-unit': 'ใช่' if m.upper() in DAY_UNIT_CT or m.upper() in ('COAT', 'OUTSOURCE')
                          or m.upper().startswith('BLACKENING') else ''})
    names_df = pd.DataFrame(name_rows)
    db_only = [m for m in db_machines if m not in set(machines_df['Machine'])]

    overlap = sorted(set(routing_df['Model']) & db_models)

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    with pd.ExcelWriter(out / 'routing_import.xlsx', engine='openpyxl') as w:
        routing_df.to_excel(w, sheet_name='routing', index=False)
    with pd.ExcelWriter(out / 'machines_import.xlsx', engine='openpyxl') as w:
        machines_df.to_excel(w, sheet_name='machines', index=False)
    summary = pd.DataFrame([
        ('รุ่น (Model)', routing_df['Model'].nunique()),
        ('แถว routing (step)', len(routing_df)),
        ('แถว machine config', len(machines_df)),
        ('รุ่นที่ซ้ำกับ DB (จะถูกแทนที่)', len(overlap)),
        ('แถวที่ตัด', len(dropped)),
        ('แถวที่ Process? ไม่ใช่ 1ST..', len(flow_notes)),
        ('จุดที่ CT ใช้ค่าเดา/ต้องตรวจ', len(ct_notes)),
        ('ที่มา CT เครื่องจักร (NL/MC/CM/SG)', ', '.join(f'{k} {v}' for k, v in ct_source.items())),
        ('จุดที่ MSE ทับ CT ใน d (2) ด้วยค่าต่าง', len(mse_overrides)),
        ('Sequence แปลก/ว่าง', len(seq_notes)),
        ('keyword ที่ต้องมีใน SCHED_DAY_UNIT_KEYWORDS', ','.join(NEEDED_DAY_KEYWORDS)),
        ('เครื่องใน DB ที่ไฟล์ใหม่ไม่ได้ใช้', ', '.join(db_only)),
    ], columns=['หัวข้อ', 'ค่า'])
    with pd.ExcelWriter(out / 'report.xlsx', engine='openpyxl') as w:
        summary.to_excel(w, sheet_name='สรุป', index=False)
        names_df.to_excel(w, sheet_name='ชื่อเครื่อง vs DB', index=False)
        pd.DataFrame(dropped).to_excel(w, sheet_name='ตัดทิ้ง', index=False)
        pd.DataFrame(ct_notes).to_excel(w, sheet_name='CT ที่ต้องตรวจ', index=False)
        pd.DataFrame(mse_overrides).to_excel(w, sheet_name='MSE ทับ CT', index=False)
        pd.DataFrame(flow_notes).to_excel(w, sheet_name='Process ไม่ปกติ', index=False)
        pd.DataFrame(seq_notes).to_excel(w, sheet_name='Sequence แปลก', index=False)

    for k, v in summary.values:
        print(f'  {k}: {v}')
    print('\nชื่อเครื่อง vs DB:')
    print(names_df.to_string(index=False))
    print(f'\n✅ เขียนไฟล์ลง {out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
