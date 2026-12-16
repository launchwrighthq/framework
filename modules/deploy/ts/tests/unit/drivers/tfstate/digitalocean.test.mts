import { describe, expect, it } from 'vitest';
import { DigitaloceanStateDriver } from '../../../../src/drivers/tfstate/digitalocean.mts';

const ref = { project: 'acme', environment: 'production', root: 'data' };

describe('DigitaloceanStateDriver', () => {
  it('locks with a lock file on Terraform 1.10 or later by default', () => {
    const d = new DigitaloceanStateDriver({ bucket: 'acme-tfstate', region: 'fra1' });
    const block = d.block(ref);
    expect([d.lock(), d.minTerraform(), block.kind === 'backend' && block.settings.use_lockfile, d.warnings(ref)]).toEqual(['lockfile', '1.10.0', true, []]);
  });

  it('warns on each plan when the settings turn the lock off', () => {
    const d = new DigitaloceanStateDriver({ bucket: 'acme-tfstate', region: 'ams3', lock: 'none' });
    const block = d.block(ref);
    expect([d.lock(), d.minTerraform(), block.kind === 'backend' && 'use_lockfile' in block.settings]).toEqual(['none', '1.6.0', false]);
    expect(d.warnings(ref)).toEqual(['state data: no lock, two runs can write at once']);
  });

  it('refuses a DynamoDB lock with deploy.state.config', () => {
    expect(() => new DigitaloceanStateDriver({ bucket: 'acme-tfstate', region: 'fra1', lock: 'dynamodb' })).toThrow(
      expect.objectContaining({ code: 'deploy.state.config', context: { driver: 'digitalocean', field: 'lock' } }),
    );
  });

  it('points the endpoint at the Spaces region of the settings', () => {
    const d = new DigitaloceanStateDriver({ bucket: 'acme-tfstate', region: 'ams3' });
    const block = d.block(ref);
    expect(block.kind === 'backend' && block.settings.endpoints).toEqual({ s3: 'https://ams3.digitaloceanspaces.com' });
  });

  it('reads the Spaces key names by default', () => {
    const d = new DigitaloceanStateDriver({ bucket: 'acme-tfstate', region: 'fra1' });
    expect(d.requires()).toEqual(['SPACES_ACCESS_KEY_ID', 'SPACES_SECRET_ACCESS_KEY']);
    expect(d.secretSettings({ SPACES_ACCESS_KEY_ID: 'id', SPACES_SECRET_ACCESS_KEY: 'secret' })).toEqual({ access_key: 'id', secret_key: 'secret' });
  });

  it('refuses a region that is not a Spaces region', () => {
    expect(() => new DigitaloceanStateDriver({ bucket: 'acme-tfstate', region: 'eu-central-1' })).toThrow(
      expect.objectContaining({ code: 'deploy.state.config', context: { driver: 'digitalocean', field: 'region' } }),
    );
  });
});
