import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AwsTarget, type EcsLike } from '../../src/services/aws-drivers.mts';
import { ComposeSshTarget, type DeployTarget } from '../../src/index.mts';
import { sameDigest } from '../../src/services/digest.mts';
import { CONTRACT_RELEASES, FakeSshClient, FakeTerraform, type TargetScenario } from '../../src/testing/index.mts';

export const OTHER_DIGEST = `sha256:${'f'.repeat(64)}`;
export const noSleep = async (): Promise<void> => undefined;

/** The port of the web service in the compose file. Caddy proxies to it; no test listens on it. */
const WEB_PORT = 3000;

/** The settings of a three-node compose target on hosts h1, h2, h3. */
export function composeConfig(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    privateKey: 'ssh-sekret-key',
    target: 'production',
    project: 'app',
    nodes: [
      { name: 'app-1', host: 'h1' },
      { name: 'app-2', host: 'h2' },
      { name: 'app-3', host: 'h3' },
    ],
    services: { web: { port: WEB_PORT, health: '/health', domain: 'app.example.com' } },
    caddy: { email: 'ops@example.com' },
    health: { attempts: 2, intervalMs: 0 },
    ...extra,
  };
}

/** Sets a contract scenario on every host of a fake SSH client. Host order is the node order. */
export function arrangeHosts(ssh: FakeSshClient, s: TargetScenario): void {
  const hosts = [...ssh.hosts.values()];
  for (const h of hosts) {
    h.pullAs = s === 'mismatch' ? OTHER_DIGEST : null;
    h.unhealthyDigests.clear();
    h.onceExit = s === 'once-exit' ? 3 : 0;
  }
  if (s === 'unhealthy') {
    const second = hosts[1]!;
    for (const r of CONTRACT_RELEASES) if (!sameDigest(r.digest, second.running?.digest)) second.unhealthyDigests.add(r.digest);
  }
}

/** A compose target over a fake SSH client with hosts h1, h2, h3. */
export function composeWorld(extra: Record<string, unknown> = {}): { target: ComposeSshTarget; ssh: FakeSshClient } {
  const ssh = new FakeSshClient(['h1', 'h2', 'h3']);
  return { target: new ComposeSshTarget(composeConfig(extra), { ssh, sleep: noSleep }), ssh };
}

/**
 * ECS in memory. After a Terraform apply, the service runs two tasks of the applied image digest.
 * `failRollout` makes the next deployment read FAILED.
 */
export function ecsWorld() {
  const state = { digest: null as string | null, failRollout: false, calls: [] as string[] };
  const ecs = {
    async send(command: { constructor: { name: string }; input: Record<string, unknown> }): Promise<never> {
      state.calls.push(command.constructor.name);
      const meta = { $metadata: { httpStatusCode: 200 } };
      if (command.constructor.name === 'DescribeServicesCommand') {
        const rolloutState = state.failRollout ? 'FAILED' : 'COMPLETED';
        return { ...meta, services: [{ serviceName: 'app', runningCount: 2, desiredCount: 2, deployments: [{ status: 'PRIMARY', rolloutState, rolloutStateReason: state.failRollout ? 'tasks failed to start' : undefined }] }] } as never;
      }
      if (command.constructor.name === 'ListTasksCommand') {
        return { ...meta, taskArns: state.digest ? ['arn:aws:ecs:eu-west-1:1:task/app/aaa111', 'arn:aws:ecs:eu-west-1:1:task/app/bbb222'] : [] } as never;
      }
      const tasks = ((command.input.tasks as string[]) ?? []).map((arn) => ({
        taskArn: arn,
        taskDefinitionArn: 'arn:aws:ecs:eu-west-1:1:task-definition/app:7',
        lastStatus: 'RUNNING',
        containers: [{ name: 'app', lastStatus: 'RUNNING', healthStatus: 'HEALTHY', imageDigest: state.digest }],
      }));
      return { ...meta, tasks } as never;
    },
  };
  return { ecs: ecs as unknown as EcsLike, state };
}

/** A fargate target with fake Terraform and fake ECS, its work folder in a new temp folder. */
export function awsWorld(extra: Record<string, unknown> = {}): { target: AwsTarget; tf: FakeTerraform; ecs: ReturnType<typeof ecsWorld>; root: string } {
  const root = mkdtempSync(join(tmpdir(), 'lw-deploy-aws-'));
  const tf = new FakeTerraform();
  tf.outputs = { ecs_cluster: 'app', ecs_service: 'app' };
  const ecs = ecsWorld();
  tf.onApply = (vars) => {
    ecs.state.digest = String(vars.image).split('@')[1] ?? null;
  };
  const target = new AwsTarget(
    { region: 'eu-west-1', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'aws-sekret', target: 'aws', project: 'app', root, state: { bucket: 'app-tfstate' }, wait: { attempts: 3, intervalMs: 0 }, ...extra },
    { terraform: tf, ecs: ecs.ecs, sleep: noSleep },
  );
  return { target, tf, ecs, root };
}

export type { DeployTarget };
