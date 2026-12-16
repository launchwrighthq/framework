import { LaunchwrightError } from '@launchwrighthq/kernel';
import { SealedBox, sealedKeyId } from '@launchwrighthq/secrets';
import { FakeStorageDriver, type StorageDriver } from '@launchwrighthq/storage';
import { describe, expect, it } from 'vitest';
import type { StateMirror } from '../../../src/drivers/tfstate/contract.mts';
import { ObjectStateMirror } from '../../../src/services/state-mirror-store.mts';
import { checkEmptyPrimary, type MirrorEntry, mirrorFor, type MirrorOptions, mirrorWarnings, storageSettings, syncMirrors } from '../../../src/services/state-mirrors.mts';
import { FakeHcpApi, makeState } from '../../support/state-files.mts';

const SEAL = Buffer.alloc(32, 3).toString('base64');
const REF = { project: 'acme', environment: 'production', root: 'app' };
const OPTS = { env: { TFSTATE_SEAL_KEY: SEAL }, prefix: 'acme/production', keep: 50, sealKey: 'TFSTATE_SEAL_KEY' };

/** A mirror that refuses every call with one error code. */
function broken(name: string, required: boolean, code = 'storage.s3.request'): StateMirror {
  const fail = async (): Promise<never> => {
    throw new LaunchwrightError(code, `mirror ${name} is down`);
  };
  return { name, required, versions: fail, write: fail, read: fail };
}

function objectMirror(name: string, required = false): ObjectStateMirror {
  return new ObjectStateMirror({ name, required, storage: new FakeStorageDriver(), box: new SealedBox({ key: SEAL }), prefix: 'acme/production' });
}

describe('mirrorFor', () => {
  it('builds an object mirror on the driver that storageFor returns', async () => {
    const built: Array<[string, Record<string, unknown>]> = [];
    const storage = new FakeStorageDriver();
    const storageFor = (driver: string, settings: Record<string, unknown>): StorageDriver => {
      built.push([driver, settings]);
      return storage;
    };
    const mirror = mirrorFor({ name: 'nas', driver: 'local', path: '/srv/tfstate', required: true }, { ...OPTS, storageFor });
    await mirror.write(REF, makeState(), { run: 'r1' });
    expect([mirror.name, mirror.required, built, [...storage.objects.keys()][0]?.startsWith('acme/production/app/')]).toEqual([
      'nas',
      true,
      [['local', { root: '/srv/tfstate' }]],
      true,
    ]);
  });

  it('refuses an object mirror without the seal key', () => {
    expect(() => mirrorFor({ name: 'copy', driver: 'fake' }, { ...OPTS, env: {} })).toThrow(
      expect.objectContaining({ code: 'deploy.state.seal-key', context: { key: 'TFSTATE_SEAL_KEY' } }),
    );
  });

  it('refuses a seal key of the wrong length', () => {
    expect(() => mirrorFor({ name: 'copy', driver: 'fake' }, { ...OPTS, env: { TFSTATE_SEAL_KEY: 'c2hvcnQ=' } })).toThrow(
      expect.objectContaining({ code: 'deploy.state.seal-key' }),
    );
  });

  it('builds an hcp mirror with the token of its hostname', async () => {
    const api = new FakeHcpApi();
    api.addWorkspace('acme-production-app-mirror');
    const seen: string[] = [];
    const hcp = (hostname: string, token: string): FakeHcpApi => {
      seen.push(hostname, token);
      return api;
    };
    const mirror = mirrorFor({ name: 'hcp', driver: 'hcp', organization: 'acme-org' }, { ...OPTS, env: { TF_TOKEN_app_terraform_io: 'tok-1' }, hcp });
    expect([await mirror.write(REF, makeState(), { run: 'r1' }), seen]).toEqual(['written', ['app.terraform.io', 'tok-1']]);
  });

  it('refuses an hcp mirror without its token key', () => {
    expect(() => mirrorFor({ name: 'hcp', driver: 'hcp', organization: 'acme-org' }, OPTS)).toThrow(
      expect.objectContaining({ code: 'deploy.state.env', context: expect.objectContaining({ keys: ['TF_TOKEN_app_terraform_io'] }) }),
    );
  });

  it('refuses an unknown driver', () => {
    expect(() => mirrorFor({ name: 'x', driver: 'ftp' }, OPTS)).toThrow(expect.objectContaining({ code: 'deploy.state.config' }));
  });
});

describe('sealBox key ring', () => {
  const SEAL_2027 = Buffer.alloc(32, 7).toString('base64');
  const RING = { sealKeys: { k2027: 'TFSTATE_SEAL_KEY_2027' }, sealCurrent: 'k2027' };

  /** A mirror on one fake store, so two key rings read the same copies. */
  function ringMirror(storage: FakeStorageDriver, opts: Partial<MirrorOptions>): StateMirror {
    return mirrorFor({ name: 'copy', driver: 'fake' }, { ...OPTS, ...opts, storageFor: () => storage });
  }

  it('opens a copy of the default key after a new current key joins the ring, and seals new copies with the new key id', async () => {
    const storage = new FakeStorageDriver();
    await ringMirror(storage, {}).write(REF, makeState({ serial: 1 }), { run: 'r1' });
    const rotated = ringMirror(storage, { ...RING, env: { TFSTATE_SEAL_KEY: SEAL, TFSTATE_SEAL_KEY_2027: SEAL_2027 } });
    const old = await rotated.read(REF, 1);
    await rotated.write(REF, makeState({ serial: 2 }), { run: 'r2' });
    const ids = [...storage.objects.values()].map((o) => sealedKeyId(o.bytes.toString('utf8')));
    expect([Buffer.from(old).equals(Buffer.from(makeState({ serial: 1 }))), ids]).toEqual([true, ['default', 'k2027']]);
  });

  it('seals with the current key and needs no default key when sealCurrent names a ring id', async () => {
    const storage = new FakeStorageDriver();
    const mirror = ringMirror(storage, { ...RING, env: { TFSTATE_SEAL_KEY_2027: SEAL_2027 } });
    await mirror.write(REF, makeState(), { run: 'r1' });
    expect([...storage.objects.values()].map((o) => sealedKeyId(o.bytes.toString('utf8')))).toEqual(['k2027']);
  });

  it('refuses a ring id whose env key is missing and names the env key, never a value', () => {
    let error: unknown;
    try {
      ringMirror(new FakeStorageDriver(), { ...RING, env: { TFSTATE_SEAL_KEY: SEAL } });
    } catch (err) {
      error = err;
    }
    expect(error).toMatchObject({ code: 'deploy.state.seal-key', context: { key: 'TFSTATE_SEAL_KEY_2027', keyId: 'k2027' }, cause: expect.objectContaining({ code: 'secrets.sealed.key' }) });
    expect((error as Error).message).toContain('TFSTATE_SEAL_KEY_2027');
    expect((error as Error).message).not.toContain(SEAL);
  });

  it('refuses a ring key of the wrong length and names its env key', () => {
    expect(() => ringMirror(new FakeStorageDriver(), { ...RING, env: { TFSTATE_SEAL_KEY_2027: 'c2hvcnQ=' } })).toThrow(
      expect.objectContaining({ code: 'deploy.state.seal-key', context: { key: 'TFSTATE_SEAL_KEY_2027' }, message: expect.not.stringContaining('c2hvcnQ=') }),
    );
  });

  it('needs the default key when sealCurrent is not set', () => {
    expect(() => ringMirror(new FakeStorageDriver(), { sealKeys: RING.sealKeys, env: { TFSTATE_SEAL_KEY_2027: SEAL_2027 } })).toThrow(
      expect.objectContaining({ code: 'deploy.state.seal-key', context: { key: 'TFSTATE_SEAL_KEY' } }),
    );
  });
});

describe('storageSettings', () => {
  const env = { SPACES_ACCESS_KEY_ID: 'sp-id', SPACES_SECRET_ACCESS_KEY: 'sp-secret', MY_ID: 'my-id', MY_SECRET: 'my-secret' };

  it('gives the Spaces endpoint of the region and the Spaces keys', () => {
    expect(storageSettings({ name: 'do', driver: 'digitalocean', bucket: 'b', region: 'fra1' }, env)).toEqual({
      bucket: 'b',
      region: 'us-east-1',
      endpoint: 'https://fra1.digitaloceanspaces.com',
      credentials: 'static',
      accessKeyId: 'sp-id',
      secretAccessKey: 'sp-secret',
    });
  });

  it('reads the keys that accessKeyEnv and secretKeyEnv name', () => {
    const entry: MirrorEntry = { name: 'r2', driver: 's3', bucket: 'b', endpoint: 'https://r2.example.com', pathStyle: true, accessKeyEnv: 'MY_ID', secretKeyEnv: 'MY_SECRET' };
    expect(storageSettings(entry, env)).toEqual({
      bucket: 'b',
      region: 'us-east-1',
      endpoint: 'https://r2.example.com',
      forcePathStyle: true,
      credentials: 'static',
      accessKeyId: 'my-id',
      secretAccessKey: 'my-secret',
    });
  });

  it('uses the AWS credential chain for an aws mirror without key names', () => {
    expect(storageSettings({ name: 'aws', driver: 'aws', bucket: 'b', region: 'eu-central-1' }, env)).toEqual({ bucket: 'b', region: 'eu-central-1', credentials: 'chain' });
  });

  it('refuses a missing store key by name', () => {
    expect(() => storageSettings({ name: 'r2', driver: 's3', bucket: 'b', endpoint: 'https://r2.example.com' }, env)).toThrow(
      expect.objectContaining({ code: 'deploy.state.env', context: expect.objectContaining({ keys: ['S3_ACCESS_KEY_ID'] }) }),
    );
  });
});

describe('syncMirrors', () => {
  it('records a failed optional mirror and writes the others', async () => {
    const good = objectMirror('good');
    const writes = await syncMirrors([broken('down', false), good], REF, makeState({ serial: 4 }), 'r1');
    expect([writes, mirrorWarnings(writes)]).toEqual([
      [
        { mirror: 'down', root: 'app', serial: 4, status: 'failed', code: 'storage.s3.request' },
        { mirror: 'good', root: 'app', serial: 4, status: 'written' },
      ],
      ['mirror down behind at serial 4'],
    ]);
  });

  it('throws for a failed required mirror after it wrote the others', async () => {
    const good = objectMirror('good');
    await expect(syncMirrors([broken('vault', true), good], REF, makeState({ serial: 4 }), 'r1')).rejects.toMatchObject({
      code: 'deploy.state.mirror',
      message: 'State of root app at serial 4: required mirror vault (storage.s3.request) failed',
      context: { mirrors: ['vault'], serial: 4 },
    });
    expect((await good.versions(REF)).map((v) => v.serial)).toEqual([4]);
  });

  it('writes the missing serial on the next sync', async () => {
    const good = objectMirror('good');
    await syncMirrors([good], REF, makeState({ serial: 4 }), 'r1');
    const writes = await syncMirrors([good], REF, makeState({ serial: 5 }), 'r2');
    expect(writes.map((w) => [w.serial, w.status])).toEqual([[5, 'written']]);
  });
});

describe('checkEmptyPrimary', () => {
  async function filled(): Promise<ObjectStateMirror> {
    const mirror = objectMirror('aws-copy');
    await mirror.write(REF, makeState({ serial: 9, resources: 2 }), { run: 'r1' });
    return mirror;
  }

  it('stops an absent primary when a mirror holds resources', async () => {
    await expect(checkEmptyPrimary(null, [await filled()], REF)).rejects.toMatchObject({
      code: 'deploy.state.empty-primary',
      message: expect.stringContaining('lw deploy state restore production --root app --from aws-copy'),
      context: { mirror: 'aws-copy', serial: 9 },
    });
  });

  it('stops a primary with no resources', async () => {
    await expect(checkEmptyPrimary(makeState({ resources: 0 }), [await filled()], REF)).rejects.toMatchObject({ code: 'deploy.state.empty-primary' });
  });

  it('passes an empty primary with allowEmpty', async () => {
    await expect(checkEmptyPrimary(null, [await filled()], REF, { allowEmpty: true })).resolves.toBeUndefined();
  });

  it('passes an empty primary when no mirror holds a copy', async () => {
    await expect(checkEmptyPrimary(null, [objectMirror('fresh')], REF)).resolves.toBeUndefined();
  });

  it('passes a primary that holds resources', async () => {
    await expect(checkEmptyPrimary(makeState({ resources: 1 }), [await filled()], REF)).resolves.toBeUndefined();
  });

  it('warns for an optional mirror that cannot be read', async () => {
    const lines: string[] = [];
    await checkEmptyPrimary(null, [broken('down', false)], REF, { warn: (line) => lines.push(line) });
    expect(lines).toEqual(['state app: mirror down cannot be read for the empty-primary check (storage.s3.request)']);
  });
});
