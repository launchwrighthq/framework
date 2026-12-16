import { describe, expect, it } from 'vitest';
import { S3StateDriver } from '../../../../src/drivers/tfstate/s3.mts';

const ref = { project: 'acme', environment: 'staging', root: 'app' };
const base = { bucket: 'acme-tfstate', endpoint: 'https://r2.example.com' };

describe('S3StateDriver', () => {
  it('sets use_lockfile and needs Terraform 1.10 by default', () => {
    const d = new S3StateDriver(base);
    const block = d.block(ref);
    expect(block.kind === 'backend' && block.settings.use_lockfile).toBe(true);
    expect(d.minTerraform()).toBe('1.10.0');
    expect(d.warnings(ref)).toEqual([]);
  });

  it('warns and sets no lock file with lock none', () => {
    const d = new S3StateDriver({ ...base, lock: 'none' });
    const block = d.block(ref);
    expect(block.kind === 'backend' && 'use_lockfile' in block.settings).toBe(false);
    expect(d.lock()).toBe('none');
    expect(d.warnings(ref)).toEqual(['state app: no lock, two runs can write at once']);
  });

  it('reads the key names that the settings give', () => {
    const d = new S3StateDriver({ ...base, accessKeyEnv: 'R2_KEY_ID', secretKeyEnv: 'R2_SECRET' });
    expect(d.requires()).toEqual(['R2_KEY_ID', 'R2_SECRET']);
    expect(d.secretSettings({ R2_KEY_ID: 'id', R2_SECRET: 'secret' })).toEqual({ access_key: 'id', secret_key: 'secret' });
  });

  it('rejects an unknown setting with deploy.state.config', () => {
    expect(() => new S3StateDriver({ ...base, lockTable: 'locks' })).toThrow(
      expect.objectContaining({ code: 'deploy.state.config', context: { driver: 's3', field: 'lockTable' } }),
    );
  });

  it('rejects a store with no endpoint', () => {
    expect(() => new S3StateDriver({ bucket: 'acme-tfstate' })).toThrow(expect.objectContaining({ code: 'deploy.state.config', context: { driver: 's3', field: 'endpoint' } }));
  });
});
