import { describe, expect, it } from 'vitest';
import { DigitaloceanStateDriver } from '../../../../src/drivers/tfstate/digitalocean.mts';

const ref = { project: 'acme', environment: 'production', root: 'data' };

describe('DigitaloceanStateDriver', () => {
  it('refuses a lock file with deploy.state.lock-unsupported', () => {
    expect(() => new DigitaloceanStateDriver({ bucket: 'acme-tfstate', region: 'fra1', lock: 'lockfile' })).toThrow(
      expect.objectContaining({ code: 'deploy.state.lock-unsupported' }),
    );
  });

  it('warns on each plan that the store has no lock', () => {
    const d = new DigitaloceanStateDriver({ bucket: 'acme-tfstate', region: 'ams3' });
    expect(d.lock()).toBe('none');
    expect(d.warnings(ref)).toEqual(['state data: no lock, two runs can write at once']);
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
