import { describe, expect, it } from 'vitest';
import { AwsStateDriver } from '../../../src/drivers/tfstate/aws.mts';
import { FakeStateDriver } from '../../../src/drivers/tfstate/fake.mts';
import { LocalStateDriver } from '../../../src/drivers/tfstate/local.mts';
import { stateConfig, stateDriverFor } from '../../../src/services/tfstate-config.mts';

const ref = { project: 'acme', environment: 'production', root: 'app' };

describe('stateConfig', () => {
  it('fills the seal key, the copy count and the mirror defaults', () => {
    const cfg = stateConfig.parse({ driver: 'digitalocean', bucket: 'acme-tfstate', region: 'fra1', mirrors: [{ name: 'nas', driver: 'local', path: '/srv/backup' }] });
    expect(cfg).toMatchObject({ sealKey: 'TFSTATE_SEAL_KEY', keep: 50, mirrors: [{ name: 'nas', driver: 'local', required: false, path: '/srv/backup' }] });
  });

  it('refuses two mirrors with one name', () => {
    const r = stateConfig.safeParse({ driver: 'local', mirrors: [{ name: 'copy', driver: 'local' }, { name: 'copy', driver: 's3' }] });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['mirrors', 1, 'name']);
  });

  it('refuses a driver outside the list', () => {
    expect(stateConfig.safeParse({ driver: 'gcs' }).success).toBe(false);
  });

  it('reads the seal key ring of the table', () => {
    const cfg = stateConfig.parse({ driver: 'local', sealKeys: { k2027: 'TFSTATE_SEAL_KEY_2027' }, sealCurrent: 'k2027' });
    expect([cfg.sealKey, cfg.sealKeys, cfg.sealCurrent]).toEqual(['TFSTATE_SEAL_KEY', { k2027: 'TFSTATE_SEAL_KEY_2027' }, 'k2027']);
  });

  it('refuses a sealCurrent that names no key of the ring', () => {
    const r = stateConfig.safeParse({ driver: 'local', sealKeys: { k2027: 'TFSTATE_SEAL_KEY_2027' }, sealCurrent: 'k2028' });
    expect(r.error?.issues.map((i) => i.path)).toEqual([['sealCurrent']]);
  });

  it('refuses the key id default in sealKeys', () => {
    const r = stateConfig.safeParse({ driver: 'local', sealKeys: { default: 'OTHER_SEAL_KEY' } });
    expect(r.error?.issues.map((i) => i.path)).toEqual([['sealKeys', 'default']]);
  });

  it('refuses a ring key id with a dot', () => {
    expect(stateConfig.safeParse({ driver: 'local', sealKeys: { 'k.2027': 'TFSTATE_SEAL_KEY_2027' } }).success).toBe(false);
  });
});

describe('stateDriverFor', () => {
  it('builds the driver of the table with its settings', () => {
    const d = stateDriverFor(stateConfig.parse({ driver: 'aws', bucket: 'acme-tfstate', region: 'eu-central-1', key: 'infra/main.tfstate' }), { projectRoot: '/work/acme', rootCount: 2 });
    expect(d).toBeInstanceOf(AwsStateDriver);
    expect(d.block(ref).settings).toMatchObject({ key: 'infra/main/app.tfstate' });
  });

  it('hands the project root to the local driver and drops the project setting', () => {
    const d = stateDriverFor(stateConfig.parse({ driver: 'local', project: 'shop' }), { projectRoot: '/work/acme' });
    expect(d).toBeInstanceOf(LocalStateDriver);
    expect(d.block(ref).settings).toEqual({ path: '/work/acme/.lw/tfstate/production/app.tfstate' });
  });

  it('keeps the mirror settings away from the primary driver', () => {
    const d = stateDriverFor(stateConfig.parse({ driver: 'fake', dir: '/srv/state', keep: 3, mirrors: [{ name: 'copy', driver: 'fake' }] }), { projectRoot: '/work/acme' });
    expect(d).toBeInstanceOf(FakeStateDriver);
  });

  it('keeps the seal key ring away from the primary driver', () => {
    const cfg = stateConfig.parse({ driver: 'aws', bucket: 'acme-tfstate', region: 'eu-central-1', sealKeys: { k2027: 'TFSTATE_SEAL_KEY_2027' }, sealCurrent: 'k2027' });
    expect(stateDriverFor(cfg, { projectRoot: '/work/acme' })).toBeInstanceOf(AwsStateDriver);
  });

  it('rejects a setting that the driver does not take with deploy.state.config', () => {
    expect(() => stateDriverFor(stateConfig.parse({ driver: 'hcp', organization: 'acme', bucket: 'acme-tfstate' }), { projectRoot: '/work/acme' })).toThrow(
      expect.objectContaining({ code: 'deploy.state.config', context: { driver: 'hcp', field: 'bucket' } }),
    );
  });
});
