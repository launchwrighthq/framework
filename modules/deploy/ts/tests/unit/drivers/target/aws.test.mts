import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AwsTarget } from '../../../../src/services/aws-drivers.mts';
import { refuseLocalState } from '../../../../src/index.mts';
import { CONTRACT_RELEASES, FakeSshClient, FakeTerraform } from '../../../../src/testing/index.mts';
import { awsWorld, noSleep } from '../../../support/worlds.mts';

const [r1, r2] = CONTRACT_RELEASES;
/** The container port of the web service of the ec2 project. */
const WEB_PORT = 8080;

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
    const root = mkdtempSync(join(tmpdir(), 'lw-deploy-ec2-'));
    const tf = new FakeTerraform();
    tf.outputs = { eip: '198.51.100.7' };
    const ssh = new FakeSshClient(['198.51.100.7']);
    const target = new AwsTarget(
      { region: 'eu-west-1', mode: 'ec2', root, state: { bucket: 'app-tfstate' }, privateKey: 'k', services: { web: { port: WEB_PORT, health: '/health' } }, health: { attempts: 1, intervalMs: 0 } },
      { terraform: tf, ssh, sleep: noSleep },
    );
    expect(target.supports('rolling')).toBe(true);
    const plan = await target.plan(r1);
    expect(plan.nodes.map((n) => `${n.node}:${n.action}`)).toEqual(['terraform:update', 'ec2:update']);
    expect(tf.calls[1]?.vars).toEqual({ app_name: 'app', aws_region: 'eu-west-1' });
    const result = await target.apply(plan);
    expect(result).toMatchObject({ status: 'applied', target: 'aws' });
    expect(result.nodes).toEqual([
      { node: 'terraform', outcome: 'updated' },
      { node: 'ec2', outcome: 'updated' },
    ]);
    expect(ssh.host('198.51.100.7').running?.digest).toBe(r1.digest);
    expect((await target.status())[0]?.digest).toBe(r1.digest);
  });
});
