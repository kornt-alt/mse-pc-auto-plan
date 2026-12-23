import { uniquePinSteps, keepValidPins } from '../stepPins';

const STEPS = [
  { flow_index: 1, step_index: 0, step_name: 'cut', alternatives: [{ machine: 'NL9' }, { machine: 'NL1' }] },
  { flow_index: 0, step_index: 1, step_name: 'FIN', alternatives: [{ machine: 'MC9' }, { machine: 'MC10' }] },
  { flow_index: 0, step_index: 0, step_name: 'CUT ', alternatives: [{ machine: 'NL1' }] },
];

test('one row per step name across flows, machines unioned in flow order', () => {
  expect(uniquePinSteps(STEPS)).toEqual([
    { key: 'CUT', step_name: 'CUT', machines: ['NL1', 'NL9'] },
    { key: 'FIN', step_name: 'FIN', machines: ['MC9', 'MC10'] },
  ]);
});

test('keeps only pins whose step and machine still exist', () => {
  const rows = uniquePinSteps(STEPS);
  expect(keepValidPins({ CUT: 'NL9', FIN: 'MC99', GONE: 'X' }, rows)).toEqual({ CUT: 'NL9' });
  expect(keepValidPins(undefined, rows)).toEqual({});
});
