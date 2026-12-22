import { describe, expect, it } from 'vitest';
import { ownValues, previewChanges, previewStops, type StopPreview } from '../../../src/services/stop-preview.mts';
import { makeState, withLimit } from '../../support/fleet.mts';

const state = makeState();
const ways = (preview: StopPreview) => preview.stops.map((stop) => [stop.id, stop.way, stop.seconds, stop.kind]);

describe('previewStops', () => {
  it('releases the idle machine and gives the busy one the grace of its group when the limit goes below the spend', () => {
    const preview = previewStops(state, 'gpu.group.video.daily', { USD: 4000 });
    expect(ways(preview)).toEqual([
      ['h-short-1', 'now', 0, 'daily'],
      ['h-long-1', 'grace', 600, 'daily'],
    ]);
    expect(preview.groups).toEqual([{ name: 'video', queued: 'wait' }]);
  });

  it('stops nothing when the limit stays above the spend', () => {
    expect(previewStops(state, 'gpu.group.video.daily', { USD: 4200 })).toEqual({ stops: [], groups: [], own: [], uncertain: false });
  });

  it('stops every paid machine that does not stop already, and no machine of the project, for the total', () => {
    const preview = previewStops(state, 'gpu.limit.mode', 'stop');
    expect(preview.stops.map((stop) => stop.id)).toEqual(['h-chat-1', 'h-chat-2', 'h-short-1', 'h-long-1']);
    expect(preview.groups.map((group) => group.name)).toEqual(['chat', 'video', 'training']);
  });

  it('stops nothing for a hold', () => {
    expect(previewStops(state, 'gpu.limit.mode', 'hold').stops).toEqual([]);
  });

  it('releases the idle machine first when the GPU limit goes down', () => {
    expect(ways(previewStops(state, 'gpu.group.video.max_gpus', 2))).toEqual([['h-short-1', 'now', 0, 'max_gpus']]);
  });

  it('stops the machines of a card type in every group', () => {
    expect(previewStops(state, 'gpu.card.rtx-4090.daily', { USD: 4000 }).stops.map((stop) => stop.id)).toEqual(['h-chat-1', 'h-chat-2']);
  });

  it('stops the groups without room when the shares of the others hold the rest of the total', () => {
    const preview = previewStops(state, 'gpu.limit.daily', { USD: 9100 });
    expect(preview.groups.map((group) => group.name)).toEqual(['video', 'training']);
    expect(ways(preview)).toEqual([
      ['h-short-1', 'now', 0, 'share'],
      ['h-long-1', 'grace', 600, 'share'],
    ]);
  });

  it('lets a busy machine above the pool max end its job', () => {
    expect(ways(previewStops(state, 'gpu.pool.video-long.max', 0))).toEqual([['h-long-1', 'idle', 0, 'max']]);
  });

  it('marks the preview of a removed live value as uncertain', () => {
    expect(previewStops(state, 'gpu.group.video.daily', null).uncertain).toBe(true);
  });

  it('names no group that the limit stopped before', () => {
    const over = withLimit(state, 'video', { spent: { USD: 5000 }, reached: 'daily' });
    expect(previewStops(over, 'gpu.group.video.daily', { USD: 4000 })).toMatchObject({ stops: [], groups: [] });
  });
});

describe('ownValues', () => {
  it('names the pool that keeps its own idle time from a change of its group', () => {
    expect(ownValues(state, 'gpu.group.video.idle_seconds')).toEqual([{ level: 'pool', name: 'video-long', field: 'idle_seconds', value: 120 }]);
  });

  it('names the groups and pools that keep their own values from a change of the defaults', () => {
    expect(ownValues(state, 'gpu.defaults.idle_seconds').map((own) => own.name)).toEqual(['video-long']);
    expect(ownValues(state, 'gpu.defaults.suppliers').map((own) => own.name)).toEqual(['livestream', 'training']);
  });
});

describe('previewChanges', () => {
  it('leaves out a pool that the same batch changes', () => {
    const group = { key: 'gpu.group.video.idle_seconds', value: 60 };
    const pool = { key: 'gpu.pool.video-long.idle_seconds', value: 60 };
    expect(previewChanges(state, [group]).own.map((own) => own.name)).toEqual(['video-long']);
    expect(previewChanges(state, [group, pool]).own).toEqual([]);
  });
});
