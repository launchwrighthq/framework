import { describe, expect, it } from 'vitest';
import { reviewEffects } from '../../../../src/console/services/gpu-review-text.mts';
import { previewChanges } from '../../../../src/services/stop-preview.mts';
import { makeState } from '../../../support/fleet.mts';

describe('reviewEffects', () => {
  it('names the waiting jobs of a group that stops when the state counts them', () => {
    const state = makeState();
    const counted = { ...state, groups: state.groups.map((group) => (group.name === 'video' ? { ...group, waiting: 12 } : group)) };
    const preview = previewChanges(counted, [{ key: 'gpu.group.video.mode', value: 'stop' }]);
    expect(reviewEffects(counted, preview).map((effect) => effect.text)).toContain('Waiting jobs of video (12) stay in the queue');
  });

  it('tells the idle machine of a removed card from the busy one', () => {
    const state = makeState();
    const lines = reviewEffects(state, previewChanges(state, [{ key: 'gpu.group.video.cards', value: ['h100-80'] }])).map((effect) => effect.text);
    expect(lines.slice(0, 2)).toEqual(['1 idle machine is released at once', '1 busy machine goes when its job ends']);
  });
});
