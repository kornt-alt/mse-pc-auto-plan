import { filterMachines, countMachines, needsAttention, unitChangeMessage } from '../machineMaster';

const ROWS = [
  { machine: 'MC9', registered: true, unit: 'MINUTE', in_routing: true, needs_calendar: false, machine_group: 'MC', model_count: 5, routing_rows: 9, calendar_days_ahead: 9 },
  { machine: 'WASH', registered: false, unit: 'DAY', in_routing: true, needs_calendar: false, model_count: 3, routing_rows: 3, calendar_days_ahead: 0 },
  { machine: 'MIX', registered: false, unit: 'MIXED', in_routing: true, needs_calendar: false, model_count: 1, routing_rows: 2 },
  { machine: 'SG1', registered: true, unit: 'MINUTE', in_routing: true, needs_calendar: true, model_count: 1, routing_rows: 1 },
];

test('filter by text (machine or group) and attention', () => {
  expect(filterMachines(ROWS, { text: 'mc' }).map((r) => r.machine)).toEqual(['MC9']);
  expect(filterMachines(ROWS, { onlyAttention: true }).map((r) => r.machine)).toEqual(['WASH', 'MIX', 'SG1']);
  expect(needsAttention(ROWS[0])).toBe(false);
});

test('counts', () => {
  expect(countMachines(ROWS)).toEqual({ total: 4, registered: 2, unregistered: 2, mixed: 1, needsCalendar: 1 });
});

test('unit change message warns CT is not converted and about missing calendar', () => {
  const m = unitChangeMessage(ROWS[1], 'MINUTE');
  expect(m).toContain('กระทบ 3 รุ่น');
  expect(m).toContain('3 นาที/ชิ้น');
  expect(m).toContain('ยังไม่มีปฏิทิน');
  expect(unitChangeMessage(ROWS[0], 'DAY')).toContain('10 วัน');
  expect(unitChangeMessage(ROWS[0], 'DAY')).not.toContain('ยังไม่มีปฏิทิน');
});
