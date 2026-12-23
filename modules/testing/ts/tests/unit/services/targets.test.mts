import { describe, expect, it } from 'vitest';
import { testingConfig } from '../../../src/config.mts';
import { FakeTarget } from '../../../src/drivers/target/fake.mts';
import { pickTarget, targetManager } from '../../../src/services/targets.mts';

const cfg = testingConfig.parse({ targets: { default: 'local', full: 'devbox-ssh', 'devbox-ssh': { target: 'lan1' } } });

describe('pickTarget', () => {
  it('CI=true picks local unless a flag names a target', () => {
    expect(pickTarget({ cfg, ci: true, use: 'gate' })).toBe('local');
    expect(pickTarget({ cfg, ci: true, use: 'gate', flag: 'devbox-runpod' })).toBe('devbox-runpod');
  });

  it('picks full for the gate of lw verify and default for lw test', () => {
    expect(pickTarget({ cfg, ci: false, use: 'gate' })).toBe('devbox-ssh');
    expect(pickTarget({ cfg, ci: false, use: 'test' })).toBe('local');
    expect(pickTarget({ cfg, ci: false, use: 'test', flag: 'actions' })).toBe('actions');
  });
});

describe('targetManager', () => {
  it('builds every target with its capabilities', () => {
    const m = targetManager(cfg);
    m.checkDrivers();
    const caps = (name: string) => [...m.driver(name).capabilities].sort();
    expect(caps('local')).toEqual(['reports', 'services']);
    expect(caps('devbox-ssh')).toEqual(['isolated', 'reports', 'services']);
    expect(caps('devbox-runpod')).toEqual(['isolated', 'rented', 'reports', 'services']);
    expect(caps('actions')).toEqual(['isolated', 'rented', 'reports']);
    expect(caps('fake')).toEqual(['isolated', 'rented', 'reports', 'services']);
  });

  it('names the built-in targets and then each target that extend adds', () => {
    const m = targetManager(cfg).extend('lab', () => new FakeTarget());
    expect(m.names()).toEqual(['local', 'devbox-ssh', 'devbox-runpod', 'actions', 'fake', 'lab']);
    expect(m.driver('lab')).toBeInstanceOf(FakeTarget);
  });

  it('refuses an unknown target name', () => {
    expect(() => targetManager(cfg).driver('circleci')).toThrow(expect.objectContaining({ code: 'kernel.driver.unknown' }));
  });
});
