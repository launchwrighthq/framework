import { recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type CpuSample, cpuTargetSettings, type Server, trackCpu, VictoriaCpuSignal } from '../../../src/index.mts';

const NOW = Date.parse('2026-11-13T12:00:00Z');
const S = cpuTargetSettings.parse({ targetCpu: 0.6, scaleOutSeconds: 180, scaleInSeconds: 900, stepSeconds: 30 });
const NAMES = ['a', 'b'];

/** One sample every 30 s over the last `seconds`, with the busy share that `busy(at)` gives each member. */
function samples(seconds: number, busy: (at: number) => number): CpuSample[] {
  const out: CpuSample[] = [];
  for (let at = NOW - seconds * 1000; at <= NOW; at += 30_000) out.push({ at, busy: { a: busy(at), b: busy(at) } });
  return out;
}

const member = (name: string, state: Server['state'] = 'running'): Server => ({
  id: name,
  name,
  provider: 'fake',
  type: 'cx22',
  location: 'fsn1',
  state,
  ipv4: null,
  labels: {},
  createdAt: null,
  billing: 'hourly',
});

describe('trackCpu', () => {
  it('scales out when every sample of the short window asks for more members', () => {
    expect(trackCpu(samples(900, (at) => (at >= NOW - 180_000 ? 0.9 : 0.5)), NOW, NAMES, S)).toEqual({ desired: 3, reason: 'CPU over 0.6 for 180s' });
  });

  it('stays when the load rose only inside part of the short window', () => {
    expect(trackCpu(samples(900, (at) => (at >= NOW - 60_000 ? 0.9 : 0.5)), NOW, NAMES, S)).toEqual({ desired: 2, reason: 'steady' });
  });

  it('scales in to the highest count of the long window when every sample asks for fewer', () => {
    expect(trackCpu(samples(900, (at) => (at === NOW ? 0.25 : 0.1)), NOW, NAMES, S)).toEqual({ desired: 1, reason: 'CPU under 0.6 for 900s' });
  });

  it('keeps the members when the samples do not reach back over the long window', () => {
    expect(trackCpu(samples(600, () => 0.1), NOW, NAMES, S)).toEqual({ desired: 2, reason: 'steady' });
  });
});

describe('VictoriaCpuSignal', () => {
  it('reads the CPU range of the running members and counts a starting member as asked for', async () => {
    const signal = new VictoriaCpuSignal({ url: 'http://victoriametrics:8428' }, { now: () => NOW, fetch: recordedFetch('fixtures/http/victoriametrics/cpu-over-target.json') });
    expect(await signal.desired('burst', [member('app-burst-1'), member('app-burst-2'), member('app-burst-3', 'starting')])).toBe(4);
    expect(signal.lastReason).toBe('CPU over 0.6 for 180s');
  });
});
