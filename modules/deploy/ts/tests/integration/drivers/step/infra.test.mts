// The infra step with a `state` table on the stub terraform binary in a real child process.
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeStorageDriver } from '@launchwrighthq/storage';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { InfraStep } from '../../../../src/drivers/step/infra.mts';
import { CliTerraformRunner } from '../../../../src/services/terraform.mts';
import { OVERRIDE_FILE } from '../../../../src/services/tfstate-override.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';
import { filesHolding, makeState } from '../../../support/state-files.mts';

const STUB = join(import.meta.dirname, '..', '..', '..', 'support', 'bin', 'terraform');
const SEAL = Buffer.alloc(32, 11).toString('base64');
/** A value that only the state bodies hold. */
const MARK = 'state-body-mark-7f3a9c';

const made: InfraStep[] = [];
afterEach(async () => {
  for (const s of made.splice(0)) await s.finish();
});

/** One root `infra/app` with no backend block, a stub binary and its files in a folder of their own, and a fake mirror store. */
async function world(state: Record<string, unknown>, opts: { stub?: Record<string, string>; env?: Record<string, string> } = {}) {
  const root = await tmpDir();
  const stubDir = await tmpDir();
  await mkdir(join(root, 'infra', 'app'), { recursive: true });
  await writeFile(join(root, 'infra', 'app', 'main.tf'), 'resource "null_resource" "x" {}\n');
  const binary = join(stubDir, 'terraform');
  copyFileSync(STUB, binary);
  const log = join(stubDir, 'calls.log');
  const storage = new FakeStorageDriver();
  const stubEnv = { TF_STUB_LOG: log, ...opts.stub };
  const step = new InfraStep(
    { roots: ['infra/app'], state: { driver: 'fake', dir: 'state', project: 'acme', ...state } },
    { terraform: (env) => new CliTerraformRunner({ binary, env: { ...env, ...stubEnv } }), state: { storageFor: () => storage } },
  );
  made.push(step);
  const ctx = stepContext({ root, env: { TFSTATE_SEAL_KEY: SEAL, ...opts.env } });
  return { root, stubDir, log, storage, step, ctx, dir: join(root, 'infra', 'app'), calls: () => readFileSync(log, 'utf8').trim().split('\n') };
}

/** Writes a state body into the stub folder and gives its path. */
function stateFile(stubDir: string, name: string, serial: number): string {
  const file = join(stubDir, name);
  writeFileSync(file, makeState({ serial, secret: MARK }));
  return file;
}

describe('InfraStep with a state table (stub terraform)', () => {
  it('lets the stub see the override file of the driver block at init', async () => {
    const w = await world({});
    await w.step.plan(w.ctx);
    expect(JSON.parse(readFileSync(`${w.log}.override`, 'utf8'))).toEqual({ terraform: { backend: { local: { path: join(w.root, 'state', 'production', 'app.tfstate') } } } });
    expect(existsSync(join(w.dir, OVERRIDE_FILE))).toBe(true);
  });

  it('gives the secret settings in a 0600 file during init only, never in argv, and finish deletes the backend copy', async () => {
    const access = 'access-key-0001-value';
    const secret = 'secret-key-0002-value';
    const w = await world({ secretKeys: ['STATE_ACCESS_KEY', 'STATE_SECRET_KEY'] }, { env: { STATE_ACCESS_KEY: access, STATE_SECRET_KEY: secret } });
    await w.step.plan(w.ctx);
    const init = w.calls().find((l) => l.includes(' init ')) ?? '';
    const file = /-backend-config=(\S+)/.exec(init)?.[1] ?? '';
    expect(readFileSync(`${w.log}.backend-mode`, 'utf8').trim()).toBe('600');
    expect(readFileSync(`${w.log}.backend`, 'utf8')).toBe(`state_access_key = "${access}"\nstate_secret_key = "${secret}"\n`);
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(w.log, 'utf8')).not.toMatch(/access-key-0001|secret-key-0002/);
    expect(existsSync(join(w.dir, '.terraform', 'terraform.tfstate'))).toBe(true);
    await w.step.finish();
    expect(existsSync(join(w.dir, '.terraform', 'terraform.tfstate'))).toBe(false);
  });

  it('deletes a backend cache that names another backend before the init of a driver root', async () => {
    // A cache of the old s3 backend makes init of a moved root ask for a state migration.
    const w = await world({});
    const cache = join(w.dir, '.terraform', 'terraform.tfstate');
    await mkdir(join(w.dir, '.terraform'), { recursive: true });
    writeFileSync(cache, '{"version":3,"backend":{"type":"s3","config":{"bucket":"old-tfstate"}}}\n');
    await w.step.plan(w.ctx);
    expect([existsSync(`${w.log}.prior-backend`), JSON.parse(readFileSync(cache, 'utf8'))]).toEqual([false, { version: 3, backend: { type: 'stub' } }]);
  });

  it('refuses a lock file on Terraform 1.9.8 before init with deploy.state.terraform-version', async () => {
    const w = await world({ driver: 'aws', bucket: 'acme-tfstate', region: 'eu-central-1', dir: undefined }, { stub: { TF_STUB_VERSION: '1.9.8' } });
    await expect(w.step.plan(w.ctx)).rejects.toMatchObject({ code: 'deploy.state.terraform-version', context: { version: '1.9.8', min: '1.10.0' } });
    expect(w.calls()).toEqual(['version -json']);
  });

  it('writes one sealed copy per serial over a plan and an apply, and nothing on a second identical plan', async () => {
    const stubDir = await tmpDir();
    const stub = { TF_STUB_STATE: stateFile(stubDir, 'primary.tfstate', 1), TF_STUB_APPLY_STATE: stateFile(stubDir, 'next.tfstate', 2) };
    const w = await world({ mirrors: [{ name: 'copy', driver: 'fake' }] }, { stub });
    await w.step.apply(await w.step.plan(w.ctx), w.ctx);
    const keys = [...w.storage.objects.keys()];
    expect(keys.map((k) => k.replace(/-[0-9a-f]{16}\.tfstate\.sealed$/, ''))).toEqual(['acme/production/app/0000000001', 'acme/production/app/0000000002']);
    const before = keys.map((k) => w.storage.objects.get(k)?.lastModified);
    await w.step.plan(w.ctx);
    expect([...w.storage.objects.keys()]).toEqual(keys);
    expect(keys.map((k) => w.storage.objects.get(k)?.lastModified)).toEqual(before);
  });

  it('keeps every byte of the pulled state out of the log, the record, the argv and the temp files', async () => {
    const stubDir = await tmpDir();
    const stub = { TF_STUB_STATE: stateFile(stubDir, 'primary.tfstate', 1), TF_STUB_APPLY_STATE: stateFile(stubDir, 'next.tfstate', 2) };
    const w = await world({ mirrors: [{ name: 'copy', driver: 'fake' }] }, { stub });
    const plan = await w.step.plan(w.ctx);
    const result = await w.step.apply(plan, w.ctx);
    expect(statSync(stub.TF_STUB_STATE).size).toBeGreaterThan(0);
    expect(JSON.stringify({ lines: w.ctx.lines, plan, result })).not.toContain(MARK);
    expect(readFileSync(w.log, 'utf8')).not.toContain(MARK);
    expect([...w.storage.objects.values()].filter((o) => Buffer.from(o.bytes).includes(MARK))).toEqual([]);
    expect(filesHolding(tmpdir(), MARK, [stubDir, w.stubDir])).toEqual([]);
  });
});
