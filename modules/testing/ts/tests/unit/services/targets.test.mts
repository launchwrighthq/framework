import { describe, expect, it } from 'vitest';
import { testingConfig } from '../../../src/config.mts';
import { FakeTarget } from '../../../src/drivers/target/fake.mts';
import { pickTarget, targetManager } from '../../../src/services/targets.mts';

const cfg = testingConfig.parse({ targets: { default: 'local', full: 'devbox-ssh', 'devbox-ssh': { target: 'lan1' } } });

describe('pickTarget', () => {
  it('CI=true picks local unless --target is given', () => {
    expect(pickTarget({ cfg, ci: true, selected: false })).toBe('local');
    expect(pickTarget({ cfg, ci: true, selected: true })).toBe('local');
    expect(pickTarget({ cfg, ci: true, selected: false, flag: 'devbox-runpod' })).toBe('devbox-runpod');
  });

  it('picks full for no selection and default for a selection', () => {
    expect(pickTarget({ cfg, ci: false, selected: false })).toBe('devbox-ssh');
    expect(pickTarget({ cfg, ci: false, selected: true })).toBe('local');
    expect(pickTarget({ cfg, ci: false, selected: true, flag: 'actions' })).toBe('actions');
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
