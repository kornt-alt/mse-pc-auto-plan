-- DEBURR: วางแผนเป็นวัน (1 วัน/ล็อต) เหมือน DEBURR-MARK-INSPEC
-- รันใน SSMS โดยเลือก database ให้ถูกก่อน (เช่น MSE) · รันซ้ำได้ · พังกลางทาง = ยกเลิกทั้งหมด
-- ต้องมีตาราง machine_master ก่อน (npm run db:apply)
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF OBJECT_ID('machine_master') IS NULL
    THROW 50001, N'ไม่มีตาราง machine_master — รัน npm run db:apply ก่อน (ยังไม่มีอะไรถูกแก้)', 1;

BEGIN TRANSACTION;

-- เก็บ CT เดิมไว้ย้อนกลับ (เก็บครั้งแรกครั้งเดียว รันซ้ำไม่ทับ)
IF OBJECT_ID('machine_config_deburr_bak') IS NULL
    SELECT id, model, flow_index, step_index, machine, cycle_time
    INTO machine_config_deburr_bak
    FROM machine_config
    WHERE machine = 'DEBURR';

-- 1) หน่วยของเครื่อง = วัน
UPDATE machine_master
SET unit = 'DAY', updated_at = SYSDATETIME(), updated_by = 'SQL'
WHERE machine = 'DEBURR';

IF @@ROWCOUNT = 0
    INSERT INTO machine_master (machine, unit, note, updated_by)
    VALUES ('DEBURR', 'DAY', N'1 วัน/ล็อต เหมือน DEBURR-MARK-INSPEC', 'SQL');

-- 2) CT = 1 วัน (ต้องทำคู่กับข้อ 1 เสมอ ไม่งั้น 10 นาทีกลายเป็น 10 วัน)
UPDATE machine_config
SET cycle_time = 1
WHERE machine = 'DEBURR';

COMMIT TRANSACTION;

-- ตรวจผล: unit ต้องเป็น DAY และ CT ต้องเป็น 1 ทุกแถว
SELECT DB_NAME() AS db, m.machine, m.unit, c.cycle_time, COUNT(c.id) AS row_count
FROM machine_master m
LEFT JOIN machine_config c ON c.machine = m.machine
WHERE m.machine = 'DEBURR'
GROUP BY m.machine, m.unit, c.cycle_time;

/* ===== ย้อนกลับ (เลือกเฉพาะส่วนนี้แล้วรัน) =====
BEGIN TRANSACTION;
UPDATE c SET c.cycle_time = b.cycle_time
FROM machine_config c JOIN machine_config_deburr_bak b ON b.id = c.id;
UPDATE machine_master SET unit = 'MINUTE' WHERE machine = 'DEBURR';
COMMIT TRANSACTION;
*/
