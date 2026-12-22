import { describe, expect, it } from 'vitest';
import { expandCards, parseSettingKey, settingKey } from '../../../src/services/setting-keys.mts';
import { makeState } from '../../support/fleet.mts';

describe('parseSettingKey', () => {
  it('reads the level, the name and the field, and refuses any other key', () => {
    expect(parseSettingKey('gpu.group.video.daily')).toEqual({ level: 'group', name: 'video', field: 'daily' });
    expect(parseSettingKey('gpu.limit.mode')).toEqual({ level: 'limit', name: '', field: 'mode' });
    expect(['gpu.group.daily', 'gpu.other.x.y', 'feed.limit.mode'].map(parseSettingKey)).toEqual([undefined, undefined, undefined]);
  });
});

describe('settingKey', () => {
  it('writes a key with a name and one without', () => {
    expect(settingKey('pool', 'video-long', 'max')).toBe('gpu.pool.video-long.max');
    expect(settingKey('defaults', '', 'daily')).toBe('gpu.defaults.daily');
  });
});

describe('expandCards', () => {
  it('replaces a card set by its card types and names each one once', () => {
    expect(expandCards(makeState(), ['a100-80', 'large'])).toEqual(['a100-80', 'h100-80']);
  });
});
