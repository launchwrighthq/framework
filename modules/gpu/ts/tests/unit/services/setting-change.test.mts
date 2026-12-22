import { describe, expect, it } from 'vitest';
import { applyChange, saveOrder, withLiveRows } from '../../../src/services/setting-change.mts';
import { settingRow } from '../../../src/services/setting-keys.mts';
import type { FleetState } from '../../../src/services/state.mts';
import { makeState } from '../../support/fleet.mts';

const state = makeState();
const limit = (of: FleetState, name: string) => of.limits.find((row) => row.name === name);

describe('applyChange', () => {
  it('moves the limit of the group that the key names', () => {
    const next = applyChange(state, { key: 'gpu.group.video.daily', value: { USD: 4000 } });
    expect(limit(next, 'video')?.daily).toEqual({ USD: 4000 });
    expect(limit(next, 'livestream')).toEqual(limit(state, 'livestream'));
    expect(settingRow(next, 'gpu.group.video.daily')).toMatchObject({ value: { USD: 4000 }, source: 'live', own: true });
  });

  it('gives a value of the defaults to the groups with no value of their own only', () => {
    const next = applyChange(state, { key: 'gpu.defaults.grace_seconds', value: 60 });
    expect(next.groups.map((group) => group.graceSeconds)).toEqual([60, 60, 60, 60]);
    expect(applyChange(state, { key: 'gpu.defaults.daily', value: { USD: 1 } }).limits).toEqual(state.limits);
  });

  it('takes the inherited value when the live value goes', () => {
    expect(limit(applyChange(state, { key: 'gpu.group.training.mode', value: null }), 'training')?.mode).toBe('run');
  });

  it('changes nothing for the reset of a value from the plan file', () => {
    expect(applyChange(state, { key: 'gpu.group.chat.daily', value: null })).toBe(state);
  });
});

describe('withLiveRows', () => {
  it('puts a newer saved value on the state and drops a live value with no row', () => {
    const next = withLiveRows(state, [{ key: 'gpu.group.video.daily', value: { USD: 4500 } }]);
    expect(limit(next, 'video')?.daily).toEqual({ USD: 4500 });
    expect(limit(next, 'training')?.mode).toBe('run');
  });
});

describe('saveOrder', () => {
  it('raises the total before a share, and lowers a share before the total', () => {
    const keys = (changes: Array<{ key: string; value: unknown }>) => saveOrder(state, changes).map((change) => change.key);
    const shareUp = { key: 'gpu.group.chat.share_daily', value: { USD: 4000 } };
    const shareDown = { key: 'gpu.group.chat.share_daily', value: { USD: 1000 } };
    expect(keys([shareUp, { key: 'gpu.limit.daily', value: { USD: 20_000 } }])).toEqual(['gpu.limit.daily', shareUp.key]);
    expect(keys([{ key: 'gpu.limit.daily', value: { USD: 3000 } }, shareDown])).toEqual([shareDown.key, 'gpu.limit.daily']);
  });
});
