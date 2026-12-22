import { describe, expect, it } from 'vitest';
import { applyChange } from '../../../src/services/setting-change.mts';
import type { FleetState, HostRow } from '../../../src/services/state.mts';
import { ownValues, previewChanges, previewStops, type StopPreview } from '../../../src/services/stop-preview.mts';
import { makeState, withLimit } from '../../support/fleet.mts';

const state = makeState();
const withHost = (id: string, over: Partial<HostRow>): FleetState => ({ ...state, hosts: state.hosts.map((host) => (host.id === id ? { ...host, ...over } : host)) });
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

  it('names the groups whose every supplier or card type is at a limit', () => {
    const named = (key: string): string[] => previewStops(state, key, 'stop').groups.map((group) => group.name);
    expect(named('gpu.supplier.vast.mode')).toEqual(['training']);
    // The group livestream rents only there, and its own limit stops it already.
    expect(named('gpu.supplier.runpod.mode')).toEqual([]);
    expect(named('gpu.card.a100-80.mode')).toEqual(['video', 'training']);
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

  it('stops the machine of the project too when its pool goes to stop', () => {
    expect(ways(previewStops(state, 'gpu.pool.chat.mode', 'stop'))).toEqual([
      ['h-chat-1', 'grace', 600, 'mode'],
      ['h-chat-2', 'now', 0, 'mode'],
      ['h-chat-3', 'now', 0, 'mode'],
    ]);
  });

  it('releases the idle machine of a card that left the list and lets the busy one end its job', () => {
    expect(ways(previewStops(state, 'gpu.group.video.cards', ['h100-80']))).toEqual([
      ['h-short-1', 'now', 0, 'cards'],
      ['h-long-1', 'idle', 0, 'cards'],
    ]);
  });

  it('names a machine that the shorter card list of its pool leaves out', () => {
    const wide = { ...state, groups: state.groups.map((group) => ({ ...group, cards: ['a100-80', 'h100-80', 'rtx-4090'] })) };
    expect(ways(previewStops(wide, 'gpu.pool.video-long.cards', ['h100-80']))).toEqual([['h-long-1', 'idle', 0, 'cards']]);
  });

  it('takes a daily limit as used up in a currency with a machine of unknown price', () => {
    const blind = withHost('h-short-1', { currency: 'EUR', priceMinor: 0, spentMinor: 0 });
    expect(ways(previewStops(blind, 'gpu.group.video.daily', { EUR: 5000 }))).toEqual([
      ['h-short-1', 'now', 0, 'daily'],
      ['h-long-1', 'grace', 600, 'daily'],
    ]);
  });

  it('bills a machine with no price at the known price of its currency', () => {
    const guessed = withHost('h-short-1', { priceMinor: 0 });
    expect(previewStops(guessed, 'gpu.group.video.daily', { USD: 4200 }).stops).toEqual([]);
  });

  it('gives the grace of the environment to a busy machine whose group left the plan', () => {
    const graced = applyChange(withHost('h-long-1', { group: 'music' }), { key: 'gpu.limit.grace_seconds', value: 900 });
    expect(ways(previewStops(graced, 'gpu.supplier.vast.mode', 'stop'))).toContainEqual(['h-long-1', 'grace', 900, 'mode']);
  });
});

describe('previewStops for an idle machine', () => {
  // Idle for 180 s at the last pass, below the idle time of 300 s.
  const waiting = withHost('h-short-1', { idleSince: '2026-12-22T18:45:00Z' });
  // Idle for an hour. Only the minimum of its pool keeps it.
  const kept = { ...withHost('h-short-1', { idleSince: '2026-12-22T17:48:00Z' }), pools: state.pools.map((pool) => (pool.name === 'video-short' ? { ...pool, min: 1 } : pool)) };

  it.each([
    ['its pool', 'gpu.pool.video-short.idle_seconds'],
    ['its group', 'gpu.group.video.idle_seconds'],
    ['the defaults', 'gpu.defaults.idle_seconds'],
  ])('releases it when the idle time of %s goes below its own', (_level, key) => {
    expect(ways(previewStops(waiting, key, 100))).toEqual([['h-short-1', 'now', 0, 'idle']]);
  });

  it('releases it when the minimum of its pool goes down', () => {
    expect(ways(previewStops(kept, 'gpu.pool.video-short.min', 0))).toEqual([['h-short-1', 'now', 0, 'idle']]);
  });

  it('keeps it while the pool wants a machine beyond its minimum', () => {
    const wanted = { ...kept, pools: kept.pools.map((pool) => (pool.name === 'video-short' ? { ...pool, want: 2 } : pool)) };
    expect(previewStops(wanted, 'gpu.pool.video-short.min', 0).stops).toEqual([]);
  });

  it('keeps it when a state names no idle time', () => {
    expect(previewStops(withHost('h-short-1', { idleSince: undefined }), 'gpu.pool.video-short.idle_seconds', 0).stops).toEqual([]);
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
