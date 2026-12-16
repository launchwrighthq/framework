// CliTerraformRunner on a stub terraform binary in a real child process.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliTerraformRunner } from '../../../src/index.mts';
import { CONTRACT_RELEASES } from '../../../src/testing/index.mts';

const [r1] = CONTRACT_RELEASES;
const STUB = join(import.meta.dirname, '..', '..', 'support', 'bin', 'terraform');

describe('CliTerraformRunner (stub binary)', () => {
  const setup = (env: Record<string, string> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-tf-'));
    const log = join(dir, 'calls.log');
    // A copy in the temp folder: a stub there is no host binary, so devbox does not require terraform.
    const binary = join(dir, 'terraform');
    copyFileSync(STUB, binary);
    return { dir, log, tf: new CliTerraformRunner({ binary, env: { TF_STUB_LOG: log, AWS_SECRET_ACCESS_KEY: 'aws-sekret', ...env } }) };
  };

  it('passes the backend as -backend-config and the vars through a 0600 var file, never argv', async () => {
    const { dir, log, tf } = setup();
    await tf.init(dir, { bucket: 'app-tfstate', key: 'aws/fargate/terraform.tfstate', dynamodb_table: 'app-tflock' });
    const plan = await tf.plan(dir, { image: `ghcr.io/acme/app@${r1.digest}`, app_secrets: { DATABASE_URL: 'postgres://sekret' } }, join(dir, 'p.tfplan'));
    expect(plan).toEqual({ changes: true, summary: 'Plan: 0 to add, 1 to change, 0 to destroy.' });
    await tf.apply(dir, join(dir, 'p.tfplan'));
    expect(await tf.output(dir)).toEqual({ ecs_cluster: 'app', database_url: 'postgres://x' });
    const calls = readFileSync(log, 'utf8').trim().split('\n');
    expect(calls[0]).toBe(`-chdir=${dir} init -input=false -no-color -reconfigure -backend-config=bucket=app-tfstate -backend-config=key=aws/fargate/terraform.tfstate -backend-config=dynamodb_table=app-tflock`);
    expect(calls[1]).toMatch(new RegExp(`^-chdir=${dir} plan -input=false -no-color -detailed-exitcode -out=${dir}/p.tfplan -var-file=.*/vars.tfvars.json$`));
    // terraform output refuses -input.
    expect(calls[3]).toBe(`-chdir=${dir} output -no-color -json`);
    expect(calls.join('\n')).not.toContain('sekret');
    expect(JSON.parse(readFileSync(`${log}.vars`, 'utf8'))).toMatchObject({ app_secrets: { DATABASE_URL: 'postgres://sekret' } });
    const varFile = (calls[1] as string).split('-var-file=')[1] as string;
    expect(existsSync(varFile)).toBe(false);
    expect(statSync(`${log}.vars`).mode & 0o077).toBe(0);
  });

  it('runs init without -reconfigure when no backend config is given', async () => {
    // Terraform refuses -reconfigure for a root with a cloud block, and such a root takes no backend config.
    const { dir, log, tf } = setup();
    await tf.init(dir, {});
    expect(readFileSync(log, 'utf8').trim()).toBe(`-chdir=${dir} init -input=false -no-color`);
  });

  it('reads exit 0 of plan as no changes, and a failed verb as deploy.terraform.<verb>', async () => {
    const quiet = setup({ TF_STUB_PLAN_EXIT: '0' });
    expect(await quiet.tf.plan(quiet.dir, {}, join(quiet.dir, 'p'))).toEqual({ changes: false, summary: 'No changes. Your infrastructure matches the configuration.' });
    const broken = setup({ TF_STUB_FAIL: 'apply' });
    await expect(broken.tf.apply(broken.dir, 'p')).rejects.toMatchObject({ code: 'deploy.terraform.apply', message: expect.stringContaining('stub failure in apply') });
  });

  it('kills a stuck call and rejects with deploy.terraform.timeout', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-tf-'));
    const binary = join(dir, 'terraform');
    copyFileSync(STUB, binary);
    const tf = new CliTerraformRunner({ binary, env: { TF_STUB_LOG: join(dir, 'calls.log'), TF_STUB_HANG: 'init' }, timeoutMs: 200 });
    const started = performance.now();
    await expect(tf.init(dir, {})).rejects.toMatchObject({ code: 'deploy.terraform.timeout' });
    // The stub sleeps 60 s: an end well before that proves the budget killed it, also under load.
    expect(performance.now() - started).toBeLessThan(30_000);
  });

  it('passes a secret backend file and -reconfigure for a state driver block, and no -reconfigure for a cloud block', async () => {
    const { dir, log, tf } = setup();
    const file = join(dir, 'backend.tfbackend');
    writeFileSync(file, 'access_key = "k"\n', { mode: 0o600 });
    await tf.init(dir, {}, { secretFile: file, cloud: false });
    await tf.init(dir, {}, { cloud: false });
    await tf.init(dir, {}, { cloud: true });
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
      `-chdir=${dir} init -input=false -no-color -reconfigure -backend-config=${file}`,
      `-chdir=${dir} init -input=false -no-color -reconfigure`,
      `-chdir=${dir} init -input=false -no-color`,
    ]);
  });

  it('pulls the state as bytes, gives null for an empty primary, and pushes on stdin with -force only on request', async () => {
    const { dir, log, tf } = setup({ TF_STUB_STATE: join(mkdtempSync(join(tmpdir(), 'lw-tf-state-')), 'primary.tfstate') });
    expect(await tf.statePull(dir)).toBeNull();
    const body = '{"version":4,"serial":3,"lineage":"l-1","resources":[]}\n';
    await tf.statePush(dir, new TextEncoder().encode(body));
    await tf.statePush(dir, new TextEncoder().encode(body), { force: true });
    expect(new TextDecoder().decode((await tf.statePull(dir)) ?? new Uint8Array())).toBe(body);
    expect([readFileSync(log, 'utf8').trim().split('\n'), readFileSync(`${log}.push`, 'utf8').trim().split('\n')]).toEqual([
      [`-chdir=${dir} state pull`, `-chdir=${dir} state push -`, `-chdir=${dir} state push -force -`, `-chdir=${dir} state pull`],
      ['no-force', 'force'],
    ]);
  });

  it('rejects a push that the binary refuses with deploy.terraform.state-push', async () => {
    const { dir, tf } = setup({ TF_STUB_FAIL: 'state-push', TF_STUB_STATE: join(mkdtempSync(join(tmpdir(), 'lw-tf-state-')), 'primary.tfstate') });
    await expect(tf.statePush(dir, new TextEncoder().encode('{"serial":1}'))).rejects.toMatchObject({ code: 'deploy.terraform.state-push' });
  });

  it('reads terraform_version of version -json', async () => {
    expect(await setup({ TF_STUB_VERSION: '1.9.8' }).tf.version()).toBe('1.9.8');
  });

  it('a missing binary is deploy.terraform.binary', async () => {
    const tf = new CliTerraformRunner({ binary: join(mkdtempSync(join(tmpdir(), 'lw-no-tf-')), 'terraform') });
    await expect(tf.init(tmpdir(), {})).rejects.toMatchObject({ code: 'deploy.terraform.binary' });
  });
});
