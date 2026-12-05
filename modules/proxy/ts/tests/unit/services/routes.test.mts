import { describe, expect, it } from 'vitest';
import { proxyConfig } from '../../../src/config.mts';
import { taskRoute } from '../../../src/services/routes.mts';

const cfg = (input: Record<string, unknown>) => proxyConfig.parse({ profiles: { a: { driver: 'fake' }, b: { driver: 'fake' } }, ...input });

describe('taskRoute', () => {
  it('resolves the chain of a task, left first, with the task fields', () => {
    expect(taskRoute(cfg({ tasks: { t: { chain: 'b | a', maxPerExit: 3, strictCountry: true } }, defaultCountry: 'US' }), 't')).toEqual({
      task: 't',
      chain: ['b', 'a'],
      required: true,
      maxPerExit: 3,
      country: 'US',
      strictCountry: true,
    });
  });

  it('gives an empty chain for the chain direct', () => {
    expect(taskRoute(cfg({ tasks: { feed: 'direct' } }), 'feed').chain).toEqual([]);
  });

  it('routes a task without an entry through the fallback', () => {
    expect(taskRoute(cfg({ fallback: 'a|b' }), 'chat.reply')).toMatchObject({ task: 'chat.reply', chain: ['a', 'b'], required: true });
  });

  it('throws proxy.task.unrouted for a task with no entry and no fallback', () => {
    expect(() => taskRoute(cfg({ tasks: { t: 'a' } }), 'other')).toThrow(expect.objectContaining({ code: 'proxy.task.unrouted', context: { task: 'other' } }));
  });
});
