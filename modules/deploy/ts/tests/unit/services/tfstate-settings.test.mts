import { describe, expect, it } from 'vitest';
import { hcpTokenKey, readSecretKeys, stateKey } from '../../../src/services/tfstate-settings.mts';

const ref = (root: string) => ({ project: 'acme', environment: 'production', root });

describe('stateKey', () => {
  it('defaults to project, environment and root', () => {
    expect(stateKey(ref('app'), {}, 2)).toBe('acme/production/app.tfstate');
  });

  it('puts the project setting in place of the project of the ref', () => {
    expect(stateKey(ref('app'), { project: 'shop' }, 1)).toBe('shop/production/app.tfstate');
  });

  it('keeps a set key as it is for a lone root', () => {
    expect(stateKey(ref('app'), { key: 'infra/main.tfstate' }, 1)).toBe('infra/main.tfstate');
  });

  it('gives two roots of one set key two keys', () => {
    const keys = ['data', 'app'].map((r) => stateKey(ref(r), { key: 'infra/main.tfstate' }, 2));
    expect(keys).toEqual(['infra/main/data.tfstate', 'infra/main/app.tfstate']);
  });

  it('appends the root to a set key that has no extension', () => {
    expect(stateKey(ref('app'), { key: 'infra.d/main' }, 2)).toBe('infra.d/main/app');
  });
});

describe('readSecretKeys', () => {
  it('rejects an empty value like a missing one', () => {
    expect(() => readSecretKeys('s3', { S3_ACCESS_KEY_ID: '' }, { access_key: 'S3_ACCESS_KEY_ID' })).toThrow(
      expect.objectContaining({ code: 'deploy.state.env', context: { driver: 's3', key: 'S3_ACCESS_KEY_ID' } }),
    );
  });
});

describe('hcpTokenKey', () => {
  it('turns the default host into the Terraform token key', () => {
    expect(hcpTokenKey('app.terraform.io')).toBe('TF_TOKEN_app_terraform_io');
  });
});
