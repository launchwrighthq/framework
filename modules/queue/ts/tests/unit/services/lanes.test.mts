import { describe, expect, it } from 'vitest';
import { laneClashes, Lanes, lanesFlag, patternsOverlap, processLanes } from '../../../src/index.mts';

const lanes = new Lanes({ task: ['tenant.*'], 'task-api': ['tenant.api.*'], operator: ['op.*'], maintenance: ['queue.*', 'prune.*'] }, 'default');

describe('Lanes', () => {
  it('gives each kind the lane of its longest matching pattern', () => {
    expect(lanes.laneOf('tenant.sync')).toBe('task');
    expect(lanes.laneOf('tenant.api.fetch')).toBe('task-api');
    expect(lanes.laneOf('queue.retention')).toBe('maintenance');
    expect(lanes.laneOf('mail.send')).toBe('default');
    expect(lanes.names).toEqual(['task', 'task-api', 'operator', 'maintenance', 'default']);
  });

  it('reads a payload rule as Python does and matches it only with the payload', () => {
    const rules = new Lanes({ task: ['tenant.*'], 'task-api': ['tenant.*[binding=api]'], flags: ['flag.*[on=true]'] });
    expect(rules.laneOf('tenant.sync', { binding: 'api' })).toBe('task-api');
    expect(rules.laneOf('tenant.sync', { binding: 'web' })).toBe('task');
    expect(rules.laneOf('tenant.sync')).toBe('task');
    expect(rules.laneOf('flag.set', { on: true })).toBe('flags');
    expect(rules.laneOf('flag.set', { on: 'yes' })).toBe('default');
  });

  it('refuses two patterns of equal length that match one kind', () => {
    const tie = new Lanes({ a: ['x.*'], b: ['*.y'] });
    expect(() => tie.laneOf('x.y')).toThrow(expect.objectContaining({ code: 'queue.lane.ambiguous' }));
    expect(() => tie.check(['x.z', 'x.y'])).toThrow(expect.objectContaining({ code: 'queue.lane.ambiguous' }));
  });

  it('selects only the kinds of the given lanes, and every kind with no lanes', () => {
    const kinds = ['tenant.sync', 'tenant.api.fetch', 'op.retry', 'mail.send'];
    expect(lanes.select(kinds, ['task'])).toEqual(['tenant.sync']);
    expect(lanes.select(kinds, ['operator', 'default'])).toEqual(['op.retry', 'mail.send']);
    expect(lanes.select(kinds, undefined)).toEqual(kinds);
    expect(() => lanes.select(kinds, ['nope'])).toThrow(expect.objectContaining({ code: 'queue.lane.unknown' }));
  });
});

describe('lanesFlag', () => {
  it('reads the lanes of a --lanes flag in both spellings', () => {
    expect(lanesFlag(['worker', '--lanes', 'task,operator'])).toEqual(['task', 'operator']);
    expect(lanesFlag(['--lanes=task'])).toEqual(['task']);
    expect(lanesFlag(['worker'])).toBeUndefined();
  });
});

describe('processLanes', () => {
  it('reads the lanes of one process of the resolved apps', () => {
    const apps = [{ name: 'reports', processes: [{ name: 'worker', lanes: ['task'] }, { name: 'beat' }] }];
    expect(processLanes(apps, 'reports', 'worker')).toEqual(['task']);
    expect(processLanes(apps, 'reports', 'beat')).toBeUndefined();
  });
});

describe('patternsOverlap', () => {
  it('finds a kind that two star patterns both match', () => {
    expect(patternsOverlap('tenant.*', 'tenant.*')).toBe(true);
    expect(patternsOverlap('a.*', '*.b')).toBe(true);
    expect(patternsOverlap('op.*', 'queue.*')).toBe(false);
    expect(patternsOverlap('a.b', 'a.c')).toBe(false);
    expect(patternsOverlap('*', 'x.y')).toBe(true);
  });
});

describe('laneClashes', () => {
  it('reports two lanes whose patterns of equal length match one kind', () => {
    const clashes = laneClashes({ task: ['shop.*'], reports: ['*.send'], operator: ['op.*'] });
    expect(clashes.map((c) => [c.lanes, c.patterns])).toEqual([[['task', 'reports'], ['shop.*', '*.send']]]);
    expect(clashes[0]?.message).toBe('queue.lanes: pattern shop.* of lane task and pattern *.send of lane reports have equal length and match one kind');
  });

  it('accepts the lanes of spec 2.6.1, where the longest pattern decides', () => {
    expect(laneClashes({ task: ['tenant.*'], 'task-api': ['tenant.api.*'], operator: ['op.*'], maintenance: ['queue.*', 'prune.*'] })).toEqual([]);
  });
});
