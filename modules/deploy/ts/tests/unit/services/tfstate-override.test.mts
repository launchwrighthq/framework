import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import type { BackendBlock } from '../../../src/drivers/tfstate/contract.mts';
import { OVERRIDE_FILE, removeOverride, renderOverride, terraformVersionOk, writeOverride } from '../../../src/services/tfstate-override.mts';

const s3: BackendBlock = { kind: 'backend', type: 's3', settings: { bucket: 'acme-tfstate', key: 'acme/production/app.tfstate', region: 'eu-central-1', use_lockfile: true, encrypt: true } };
const cloud: BackendBlock = { kind: 'cloud', settings: { organization: 'acme', hostname: 'app.terraform.io', workspaces: { name: 'acme-production-app' } } };

describe('renderOverride', () => {
  it('nests a backend block under terraform.backend and its type', () => {
    expect(JSON.parse(renderOverride(s3))).toEqual({ terraform: { backend: { s3: s3.settings } } });
  });

  it('nests a cloud block under terraform.cloud', () => {
    expect(JSON.parse(renderOverride(cloud))).toEqual({ terraform: { cloud: cloud.settings } });
  });
});

describe('writeOverride and removeOverride', () => {
  it('writes the file into the root and deletes it again', async () => {
    const dir = await tmpDir();
    await writeOverride(dir, s3);
    expect(await readFile(join(dir, OVERRIDE_FILE), 'utf8')).toBe(renderOverride(s3));
    await removeOverride(dir);
    expect(existsSync(join(dir, OVERRIDE_FILE))).toBe(false);
  });

  it('accepts a root that holds no override file', async () => {
    const dir = await tmpDir();
    await expect(removeOverride(dir)).resolves.toBeUndefined();
  });

  it('wraps any other delete failure in deploy.state.override', async () => {
    const dir = await tmpDir();
    // A folder at the file path makes rm fail with a code other than ENOENT.
    await mkdir(join(dir, OVERRIDE_FILE));
    await expect(removeOverride(dir)).rejects.toMatchObject({ code: 'deploy.state.override' });
  });
});

describe('terraformVersionOk', () => {
  it.each([
    ['1.10.0', '1.10.0', true],
    ['1.10.5', '1.10.0', true],
    ['v1.11.0', '1.10.0', true],
    ['1.9.8', '1.10.0', false],
    ['1.10.0-beta1', '1.10.0', false],
    ['2.0.0', '1.10.0', true],
    ['1.6', '1.6.0', true],
  ])('compares %s against %s as %s', (version, min, ok) => {
    expect(terraformVersionOk(version, min)).toBe(ok);
  });

  it('rejects a version it cannot read with deploy.state.terraform-version', () => {
    expect(() => terraformVersionOk('dev', '1.10.0')).toThrow(expect.objectContaining({ code: 'deploy.state.terraform-version' }));
  });
});
