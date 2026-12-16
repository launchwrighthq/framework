import { describe, expect, it } from 'vitest';
import { AwsStateDriver } from '../../../../src/drivers/tfstate/aws.mts';

const ref = { project: 'acme', environment: 'production', root: 'fargate' };

describe('AwsStateDriver', () => {
  it('keeps the legacy key and the lock table of an old aws target config', () => {
    const d = new AwsStateDriver({ bucket: 'acme-tfstate', lock: 'dynamodb' }, { legacyKey: 'aws/fargate/terraform.tfstate', region: 'eu-west-1' });
    expect(d.block(ref)).toEqual({
      kind: 'backend',
      type: 's3',
      settings: { bucket: 'acme-tfstate', key: 'aws/fargate/terraform.tfstate', region: 'eu-west-1', encrypt: true, dynamodb_table: 'acme-tflock' },
    });
    expect(d.lock()).toBe('dynamodb');
    expect(d.minTerraform()).toBeUndefined();
  });

  it('takes the region of the options when the settings name none', () => {
    const d = new AwsStateDriver({ bucket: 'acme-tfstate' }, { region: 'us-west-2' });
    const block = d.block(ref);
    expect(block.kind === 'backend' && block.settings.region).toBe('us-west-2');
  });

  it('refuses a config with no region anywhere', () => {
    expect(() => new AwsStateDriver({ bucket: 'acme-tfstate' })).toThrow(expect.objectContaining({ code: 'deploy.state.config', context: { driver: 'aws', field: 'region' } }));
  });

  it('gives no secret settings without key names, so the provider chain applies', () => {
    const d = new AwsStateDriver({ bucket: 'acme-tfstate', region: 'eu-central-1' });
    expect(d.requires()).toEqual([]);
    expect(d.secretSettings({})).toEqual({});
  });

  it('refuses one key name without the other', () => {
    expect(() => new AwsStateDriver({ bucket: 'acme-tfstate', region: 'eu-central-1', accessKeyEnv: 'STATE_KEY_ID' })).toThrow(
      expect.objectContaining({ code: 'deploy.state.config' }),
    );
  });

  it('throws deploy.state.env when a named key is missing from the run env', () => {
    const d = new AwsStateDriver({ bucket: 'acme-tfstate', region: 'eu-central-1', accessKeyEnv: 'STATE_KEY_ID', secretKeyEnv: 'STATE_SECRET' });
    expect(() => d.secretSettings({ STATE_KEY_ID: 'id' })).toThrow(expect.objectContaining({ code: 'deploy.state.env', context: { driver: 'aws', key: 'STATE_SECRET' } }));
  });

  it('refuses a lock table beside a lock file', () => {
    expect(() => new AwsStateDriver({ bucket: 'acme-tfstate', region: 'eu-central-1', lockTable: 'locks' })).toThrow(
      expect.objectContaining({ code: 'deploy.state.config', context: { driver: 'aws', field: 'lockTable' } }),
    );
  });
});
