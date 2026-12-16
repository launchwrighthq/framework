import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeStorageDriver } from '@launchwrighthq/storage';
import { describe, expect, it } from 'vitest';
import { AwsTarget } from '../../../../src/services/aws-drivers.mts';
import { refuseLocalState } from '../../../../src/index.mts';
import { OVERRIDE_FILE } from '../../../../src/services/tfstate-override.mts';
import { CONTRACT_RELEASES, FakeSshClient, FakeTerraform } from '../../../../src/testing/index.mts';
import { FakeHcpApi, makeState } from '../../../support/state-files.mts';
import { awsWorld, ecsWorld, noSleep } from '../../../support/worlds.mts';

const [r1, r2] = CONTRACT_RELEASES;
/** The container port of the web service of the ec2 project. */
const WEB_PORT = 8080;
/** The address of the ec2 box: the `eip` output of the fake Terraform. */
const BOX = '198.51.100.7';
/** The Terraform variables that give the rollout its SSH access to the box. */
const SSH_VARS = { deploy_ssh_public_key: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTests deploy@ci', ssh_cidrs: ['203.0.113.10/32'] };
const RANGES = { v4: ['173.245.48.0/20', '103.21.244.0/22'], v6: ['2400:cb00::/32'] };

/** An ec2 target with fake Terraform and a fake SSH host at the address of the box. */
function ec2World(extra: Record<string, unknown> = {}): { target: AwsTarget; tf: FakeTerraform; ssh: FakeSshClient } {
  const root = mkdtempSync(join(tmpdir(), 'lw-deploy-ec2-'));
  const tf = new FakeTerraform();
  tf.outputs = { eip: BOX };
  const ssh = new FakeSshClient([BOX]);
  const target = new AwsTarget(
    { region: 'eu-west-1', mode: 'ec2', root, state: { bucket: 'app-tfstate' }, privateKey: 'k', services: { web: { port: WEB_PORT, health: '/health' } }, health: { attempts: 1, intervalMs: 0 }, vars: SSH_VARS, ...extra },
    { terraform: tf, ssh, sleep: noSleep },
  );
  return { target, tf, ssh };
}

describe('aws target', () => {
  it('inits the S3 backend with a DynamoDB lock and pins the image by digest', async () => {
    const { target, tf, root } = awsWorld();
    await target.plan(r1);
    expect(tf.calls[0]).toEqual({
      verb: 'init',
      dir: join(root, '.lw', 'deploy', 'aws', 'fargate'),
      backend: { bucket: 'app-tfstate', key: 'aws/fargate/terraform.tfstate', region: 'eu-west-1', dynamodb_table: 'app-tflock', encrypt: 'true' },
    });
    expect(tf.calls[1]?.vars).toMatchObject({ app_name: 'app', aws_region: 'eu-west-1', image: `ghcr.io/acme/app@${r1.digest}`, app_secrets: r1.env });
    expect(existsSync(join(root, '.lw', 'deploy', 'aws', 'fargate', 'main.tf'))).toBe(true);
  });

  it('refuses to plan without a state bucket: state is never local', async () => {
    const { target, tf } = awsWorld({ state: {} });
    await expect(target.plan(r1)).rejects.toMatchObject({ code: 'deploy.aws.state', context: { key: 'state.bucket' } });
    expect(tf.calls).toEqual([]);
  });

  it('refuses to run when the target folder holds a local terraform.tfstate', async () => {
    const { target, tf, root } = awsWorld();
    mkdirSync(join(root, '.lw', 'deploy', 'aws', 'fargate'), { recursive: true });
    writeFileSync(join(root, '.lw', 'deploy', 'aws', 'fargate', 'terraform.tfstate'), '{}');
    await expect(target.plan(r1)).rejects.toMatchObject({ code: 'deploy.aws.local-state' });
    expect(tf.calls).toEqual([]);
    expect(() => refuseLocalState(join(root, '.lw', 'deploy', 'aws', 'fargate'))).toThrow(/migrate-state/);
  });

  it('keeps no Terraform plan file on disk after a plan alone, and applies the plan it holds in memory', async () => {
    const { target, tf } = awsWorld();
    const plan = await target.plan(r1);
    const planned = tf.calls.find((c) => c.verb === 'plan');
    expect(existsSync(planned?.planFile ?? '')).toBe(false);
    expect(JSON.stringify(plan.detail)).not.toContain(String(planned?.planFile));

    await target.apply(plan);
    const applied = tf.calls.find((c) => c.verb === 'apply');
    expect(tf.applied).toEqual(planned?.vars);
    expect(existsSync(applied?.planFile ?? '')).toBe(false);
  });

  it('a failed terraform apply stops the rollout', async () => {
    const { target, tf } = awsWorld();
    tf.failApply = true;
    const result = await target.apply(await target.plan(r1));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.terraform' });
  });

  it('an ECS deployment that fails its circuit breaker stops as unhealthy', async () => {
    const { target, ecs } = awsWorld();
    ecs.state.failRollout = true;
    const result = await target.apply(await target.plan(r1));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.unhealthy', reason: 'ECS rollout failed: tasks failed to start' });
  });

  it('tasks that run another digest after the rollout stop it with deploy.rollout.digest', async () => {
    const { target, tf, ecs } = awsWorld();
    tf.onApply = () => void (ecs.state.digest = r2.digest);
    const result = await target.apply(await target.plan(r1));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.digest' });
  });

  it('ec2 mode applies the box, then rolls the app on it with compose over SSH', async () => {
    const { target, tf, ssh } = ec2World();
    expect(target.supports('rolling')).toBe(true);
    const plan = await target.plan(r1);
    expect(plan.nodes.map((n) => `${n.node}:${n.action}`)).toEqual(['terraform:update', 'ec2:update']);
    expect(tf.calls[1]?.vars).toEqual({ app_name: 'app', aws_region: 'eu-west-1', ...SSH_VARS });
    const result = await target.apply(plan);
    expect(result).toMatchObject({ status: 'applied', target: 'aws' });
    expect(result.nodes).toEqual([
      { node: 'terraform', outcome: 'updated' },
      { node: 'ec2', outcome: 'updated' },
    ]);
    expect(ssh.host(BOX).running?.digest).toBe(r1.digest);
    expect((await target.status())[0]?.digest).toBe(r1.digest);
  });

  it('ec2 mode with caddy.cloudflareOnly passes the IPv4 ranges as web_ingress_cidrs', async () => {
    const { target, tf } = ec2World({ caddy: { cloudflareOnly: true, cloudflareRanges: RANGES } });
    await target.plan(r1);
    expect(tf.calls[1]).toMatchObject({ verb: 'plan', vars: { app_name: 'app', aws_region: 'eu-west-1', ...SSH_VARS, web_ingress_cidrs: RANGES.v4 } });
  });

  it('ec2 mode keeps the web_ingress_cidrs of the target vars over the Cloudflare ranges', async () => {
    const own = ['203.0.113.0/24'];
    const { target, tf } = ec2World({ caddy: { cloudflareOnly: true, cloudflareRanges: RANGES }, vars: { ...SSH_VARS, web_ingress_cidrs: own } });
    await target.plan(r1);
    expect(tf.calls[1]?.vars?.web_ingress_cidrs).toEqual(own);
  });

  it('ec2 mode without caddy.cloudflareOnly leaves web_ingress_cidrs to the default of the root', async () => {
    const { target, tf } = ec2World({ caddy: { cloudflareOnly: false, cloudflareRanges: RANGES } });
    await target.plan(r1);
    expect(tf.calls[1]?.vars).not.toHaveProperty('web_ingress_cidrs');
  });

  it('ec2 mode refuses caddy.cloudflareOnly without the ranges before Terraform runs', async () => {
    const { target, tf } = ec2World({ caddy: { cloudflareOnly: true } });
    await expect(target.plan(r1)).rejects.toMatchObject({ code: 'deploy.target.config', context: { key: 'caddy.cloudflareOnly' } });
    expect(tf.calls).toEqual([]);
  });

  it.each([
    ['the key and the source list', {}, ['deploy_ssh_public_key', 'ssh_cidrs']],
    ['the key', { ssh_cidrs: SSH_VARS.ssh_cidrs }, ['deploy_ssh_public_key']],
    ['the source list', { deploy_ssh_public_key: SSH_VARS.deploy_ssh_public_key, ssh_cidrs: [] }, ['ssh_cidrs']],
  ])('ec2 mode refuses to plan without %s and without sshHost, before Terraform runs', async (_, vars, missing) => {
    const { target, tf } = ec2World({ vars });
    const refused = await target.plan(r1).catch((err: unknown) => err);
    expect(refused).toMatchObject({ code: 'deploy.aws.ssh', context: { target: 'aws', missing } });
    expect((refused as Error).message).toContain('deploy_ssh_public_key');
    expect((refused as Error).message).toContain('ssh_cidrs');
    expect(tf.calls).toEqual([]);
  });

  it('ec2 mode refuses to apply a plan without the key and the source list', async () => {
    const { target, tf } = ec2World({ vars: {} });
    const plan = { target: 'aws', driver: 'aws', release: r1, nodes: [{ node: 'terraform', action: 'update' as const, from: null, to: r1.digest }], notes: [], detail: { dir: '/x', plan: new Uint8Array([1]), changes: true } };
    await expect(target.apply(plan)).rejects.toMatchObject({ code: 'deploy.aws.ssh' });
    expect(tf.calls).toEqual([]);
  });

  it('ec2 mode with sshHost plans without the key and the source list', async () => {
    const { target, tf } = ec2World({ vars: {}, sshHost: BOX });
    const plan = await target.plan(r1);
    expect(plan.nodes.map((n) => n.node)).toEqual(['terraform', 'ec2']);
    expect(tf.calls[1]?.vars).toEqual({ app_name: 'app', aws_region: 'eu-west-1' });
  });
});

const SEAL = Buffer.alloc(32, 5).toString('base64');

/** A fargate target with a `state` table, its mirrors on one fake store and one fake HCP API. */
function stateWorld(state: Record<string, unknown>) {
  const root = mkdtempSync(join(tmpdir(), 'lw-deploy-aws-state-'));
  const tf = new FakeTerraform();
  tf.outputs = { ecs_cluster: 'app', ecs_service: 'app' };
  const ecs = ecsWorld();
  tf.onApply = (vars) => {
    ecs.state.digest = String(vars.image).split('@')[1] ?? null;
  };
  const storage = new FakeStorageDriver();
  const hcp = new FakeHcpApi();
  const target = new AwsTarget(
    { region: 'eu-west-1', target: 'aws', project: 'app', root, state, wait: { attempts: 3, intervalMs: 0 } },
    { terraform: tf, ecs: ecs.ecs, sleep: noSleep, state: { storageFor: () => storage, hcp: () => hcp } },
  );
  return { target, tf, storage, hcp, root, dir: join(root, '.lw', 'deploy', 'aws', 'fargate') };
}

const RUN = { env: { TFSTATE_SEAL_KEY: SEAL, TF_TOKEN_app_terraform_io: 'hcp-token-0001' } };

describe('aws target with a state table', () => {
  it('inits against the override file of state.driver with the key of the target and mode', async () => {
    const w = stateWorld({ driver: 'aws', bucket: 'acme-tfstate' });
    await w.target.plan(r1);
    expect(JSON.parse(readFileSync(join(w.dir, OVERRIDE_FILE), 'utf8'))).toEqual({
      terraform: { backend: { s3: { bucket: 'acme-tfstate', key: 'app/aws/fargate.tfstate', region: 'eu-west-1', encrypt: true, use_lockfile: true } } },
    });
    expect(w.tf.calls.slice(0, 3).map((c) => c.verb)).toEqual(['version', 'init', 'plan']);
    expect(w.tf.calls[1]).toEqual({ verb: 'init', dir: w.dir, backend: {}, cloud: false });
  });

  it('keeps the old backend values of a table without driver and copies each state to its mirror', async () => {
    const w = stateWorld({ bucket: 'app-tfstate', mirrors: [{ name: 'copy', driver: 'fake' }] });
    w.tf.state = makeState({ serial: 7 });
    w.tf.nextState = makeState({ serial: 8 });
    await w.target.apply(await w.target.plan(r1, RUN));
    expect(w.tf.calls[0]).toEqual({ verb: 'init', dir: w.dir, backend: { bucket: 'app-tfstate', key: 'aws/fargate/terraform.tfstate', region: 'eu-west-1', dynamodb_table: 'app-tflock', encrypt: 'true' } });
    expect(existsSync(join(w.dir, OVERRIDE_FILE))).toBe(false);
    expect([...w.storage.objects.keys()].map((k) => k.replace(/-[0-9a-f]{16}\.tfstate\.sealed$/, ''))).toEqual(['app/aws/fargate/0000000007', 'app/aws/fargate/0000000008']);
  });

  it('stops the plan on an empty primary while a mirror holds resources, unless the run allows it', async () => {
    const w = stateWorld({ bucket: 'app-tfstate', mirrors: [{ name: 'copy', driver: 'fake' }] });
    w.tf.state = makeState({ serial: 7, resources: 3 });
    await w.target.plan(r1, RUN);
    w.tf.state = null;
    await expect(w.target.plan(r1, RUN)).rejects.toMatchObject({ code: 'deploy.state.empty-primary', context: { mirror: 'copy', serial: 7 } });
    await expect(w.target.plan(r1, { ...RUN, allowEmptyState: true })).resolves.toMatchObject({ target: 'aws' });
  });

  it('warns on a failed optional mirror and stops on a failed required one after the apply', async () => {
    const optional = stateWorld({ bucket: 'app-tfstate', mirrors: [{ name: 'hcp-copy', driver: 'hcp', organization: 'acme' }] });
    const required = stateWorld({ bucket: 'app-tfstate', mirrors: [{ name: 'hcp-copy', driver: 'hcp', organization: 'acme', required: true }] });
    for (const w of [optional, required]) {
      w.hcp.addWorkspace('app-aws-fargate-mirror');
      w.tf.state = makeState({ serial: 7 });
      w.tf.nextState = makeState({ serial: 8 });
    }
    const kept = await optional.target.plan(r1, RUN);
    const stopping = await required.target.plan(r1, RUN);
    optional.hcp.failCreate = true;
    required.hcp.failCreate = true;
    const events: string[] = [];
    expect((await optional.target.apply(kept, { onEvent: (e) => events.push(`${e.step} ${e.ok} ${e.detail ?? ''}`) })).status).toBe('applied');
    expect(events).toContain('terraform false mirror hcp-copy behind at serial 8');
    expect(await required.target.apply(stopping)).toMatchObject({ status: 'stopped', code: 'deploy.state.mirror' });
  });

  it('gives each mirror that the apply left behind in the result', async () => {
    const w = stateWorld({ bucket: 'app-tfstate', mirrors: [{ name: 'hcp-copy', driver: 'hcp', organization: 'acme' }] });
    w.hcp.addWorkspace('app-aws-fargate-mirror');
    w.tf.state = makeState({ serial: 7 });
    w.tf.nextState = makeState({ serial: 8 });
    const plan = await w.target.plan(r1, RUN);
    w.hcp.failCreate = true;
    const result = await w.target.apply(plan);
    expect(result.status).toBe('applied');
    expect(result.mirrorsBehind?.map(({ mirror, root, serial }) => ({ mirror, root, serial }))).toEqual([{ mirror: 'hcp-copy', root: 'fargate', serial: 8 }]);
    expect(result.mirrorsBehind?.[0]?.code).toMatch(/^deploy\.state\./);
  });

  it('rolls back with the run env that the rollback options give', async () => {
    const w = stateWorld({ bucket: 'app-tfstate', mirrors: [{ name: 'copy', driver: 'fake' }] });
    w.tf.state = makeState({ serial: 7 });
    await expect(w.target.rollback(r2)).rejects.toMatchObject({ code: 'deploy.state.seal-key' });
    await expect(w.target.rollback(r2, {}, RUN)).resolves.toMatchObject({ status: 'applied' });
  });
});

/** The env of an `s3` primary, whose access key and secret key are secret backend settings. */
const S3_RUN = { env: { S3_ACCESS_KEY_ID: 'minio-access-0001', S3_SECRET_ACCESS_KEY: 'minio-secret-0001' } };
const S3_STATE = { driver: 's3', bucket: 'acme-tfstate', endpoint: 'https://minio.example.com' };
/** The env of a `digitalocean` primary, whose Spaces keys are secret backend settings. */
const DO_RUN = { env: { SPACES_ACCESS_KEY_ID: 'spaces-access-0001', SPACES_SECRET_ACCESS_KEY: 'spaces-secret-0001' } };
const DO_STATE = { driver: 'digitalocean', bucket: 'acme-tfstate', region: 'fra1' };

describe('aws target cleanup of the secret backend settings', () => {
  const cacheOf = (dir: string): string => join(dir, '.terraform', 'terraform.tfstate');

  it('deletes the backend cache after a plan that no apply follows', async () => {
    const w = stateWorld(S3_STATE);
    w.tf.cacheBackend = true;
    await w.target.plan(r1, S3_RUN);
    expect(w.tf.calls.filter((c) => c.verb === 'init')).toHaveLength(1);
    expect(existsSync(cacheOf(w.dir))).toBe(false);
  });

  it('deletes the backend cache after a plan that Terraform fails', async () => {
    const w = stateWorld(S3_STATE);
    w.tf.cacheBackend = true;
    w.tf.failPlan = true;
    await expect(w.target.plan(r1, S3_RUN)).rejects.toMatchObject({ code: 'deploy.terraform.plan' });
    expect(existsSync(cacheOf(w.dir))).toBe(false);
  });

  it('deletes the backend cache after a plan that the empty-primary guard stops', async () => {
    const w = stateWorld({ ...S3_STATE, mirrors: [{ name: 'copy', driver: 'fake' }] });
    w.tf.cacheBackend = true;
    const run = { env: { ...S3_RUN.env, ...RUN.env } };
    w.tf.state = makeState({ serial: 7, resources: 3 });
    await w.target.plan(r1, run);
    w.tf.state = null;
    await expect(w.target.plan(r1, run)).rejects.toMatchObject({ code: 'deploy.state.empty-primary' });
    expect(existsSync(cacheOf(w.dir))).toBe(false);
  });

  it('inits again before the apply of a plan and deletes the backend cache after it', async () => {
    const w = stateWorld(S3_STATE);
    w.tf.cacheBackend = true;
    const plan = await w.target.plan(r1, S3_RUN);
    expect(await w.target.apply(plan)).toMatchObject({ status: 'applied' });
    expect(w.tf.calls.map((c) => c.verb).filter((v) => v === 'init' || v === 'apply')).toEqual(['init', 'init', 'apply']);
    expect(existsSync(cacheOf(w.dir))).toBe(false);
  });

  it('keeps one init for a store without secret settings', async () => {
    const w = stateWorld({ bucket: 'app-tfstate' });
    await w.target.apply(await w.target.plan(r1));
    expect(w.tf.calls.filter((c) => c.verb === 'init')).toHaveLength(1);
  });

  it('inits with the run env before it reads the outputs for a status after a plan, and deletes the backend cache after it', async () => {
    const w = stateWorld(DO_STATE);
    w.tf.cacheBackend = true;
    await w.target.plan(r1, DO_RUN);
    expect(existsSync(cacheOf(w.dir))).toBe(false);
    await expect(w.target.status(DO_RUN)).resolves.toEqual([]);
    expect(w.tf.calls.slice(-2).map((c) => c.verb)).toEqual(['init', 'output']);
    expect(w.tf.calls.at(-2)?.secretFile).toBeDefined();
    expect(existsSync(cacheOf(w.dir))).toBe(false);
  });

  it('reads the digest of each task in a status after an apply', async () => {
    const w = stateWorld(DO_STATE);
    w.tf.cacheBackend = true;
    expect(await w.target.apply(await w.target.plan(r1, DO_RUN))).toMatchObject({ status: 'applied' });
    expect((await w.target.status(DO_RUN)).map((n) => n.digest)).toEqual([r1.digest, r1.digest]);
    expect(existsSync(cacheOf(w.dir))).toBe(false);
  });

  it('refuses a status without the store keys in the run env with deploy.state.env', async () => {
    const w = stateWorld(DO_STATE);
    w.tf.cacheBackend = true;
    await w.target.plan(r1, DO_RUN);
    await expect(w.target.status()).rejects.toMatchObject({ code: 'deploy.state.env' });
  });

  it('reads the status of a table without driver with no init', async () => {
    const w = stateWorld({ bucket: 'app-tfstate' });
    w.tf.cacheBackend = true;
    await w.target.apply(await w.target.plan(r1));
    expect((await w.target.status()).map((n) => n.digest)).toEqual([r1.digest, r1.digest]);
    expect(w.tf.calls.filter((c) => c.verb === 'init')).toHaveLength(1);
  });
});

describe('aws target state table without driver', () => {
  it.each([
    ['lock', { lock: 'lockfile' }],
    ['accessKeyEnv', { accessKeyEnv: 'STATE_ACCESS_KEY' }],
    ['endpoint', { endpoint: 'https://minio.example.com' }],
  ])('refuses the driver setting %s with deploy.state.config', (key, extra) => {
    const refused = (() => {
      try {
        return new AwsTarget({ region: 'eu-west-1', state: { bucket: 'app-tfstate', ...extra } });
      } catch (err) {
        return err;
      }
    })();
    expect(refused).toMatchObject({ code: 'deploy.state.config', context: { keys: [key] } });
    expect((refused as Error).message).toContain('Set state.driver');
  });

  it('takes the old keys, the mirror keys and the seal key ring', () => {
    const state = { bucket: 'app-tfstate', key: 'k/terraform.tfstate', lockTable: 'app-lock', region: 'eu-west-2', sealKey: 'SEAL_A', sealKeys: { b: 'SEAL_B' }, sealCurrent: 'b', keep: 5, mirrors: [{ name: 'copy', driver: 'fake' }] };
    expect(new AwsTarget({ region: 'eu-west-1', state }).cfg.state).toMatchObject({ bucket: 'app-tfstate', lockTable: 'app-lock', sealCurrent: 'b', keep: 5 });
  });
});
