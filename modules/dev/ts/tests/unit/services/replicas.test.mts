import { describe, expect, it } from 'vitest';
import { MAX_REPLICAS, parseDevConfig, parseScale, standsFor } from '../../../src/index.mts';

describe('parseScale', () => {
  it('reads a copy count per surface, app or module', () => {
    expect(parseScale('api.worker=3, mail=2')).toEqual({ 'api.worker': 3, mail: 2 });
    expect(parseScale(undefined)).toEqual({});
  });

  it('refuses a count outside 1 to the maximum and an item without a count', () => {
    for (const text of ['mail=0', `mail=${MAX_REPLICAS + 1}`, 'mail', 'mail=two']) {
      expect(() => parseScale(text)).toThrow(expect.objectContaining({ code: 'dev.replicas.option' }));
    }
  });
});

describe('standsFor', () => {
  it('matches a surface, the surfaces of an app or module, and the copies of a surface', () => {
    const all = ['api.api', 'api.worker-1', 'api.worker-2', 'mail-1', 'mailer', 'gpu.broker'];
    expect(all.filter((s) => standsFor('api.worker', s))).toEqual(['api.worker-1', 'api.worker-2']);
    expect(all.filter((s) => standsFor('api', s))).toEqual(['api.api', 'api.worker-1', 'api.worker-2']);
    expect(all.filter((s) => standsFor('mail', s))).toEqual(['mail-1']);
    expect(all.filter((s) => standsFor('gpu.broker', s))).toEqual(['gpu.broker']);
  });
});

describe('devConfig count', () => {
  it('accepts count from 1 to the maximum in dev.processes and dev.surfaces', () => {
    expect(parseDevConfig({ dev: { processes: { 'jobs.worker': { count: MAX_REPLICAS } } } }).processes['jobs.worker']).toEqual({ count: MAX_REPLICAS });
    expect(parseDevConfig({ dev: { surfaces: { mail: { cmd: 'm', count: 2 } } } }).surfaces.mail?.count).toBe(2);
    expect(() => parseDevConfig({ dev: { processes: { 'jobs.worker': { count: MAX_REPLICAS + 1 } } } })).toThrow();
    expect(() => parseDevConfig({ dev: { surfaces: { mail: { cmd: 'm', count: 0 } } } })).toThrow();
  });
});
