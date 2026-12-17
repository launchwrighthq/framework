import { createContainer } from '@launchwrighthq/kernel';
import { describe } from 'vitest';
import { ComposeSshTarget, type DeployTarget, DigitaloceanAppTarget, DigitaloceanTarget, FakeTarget, SshNodesTarget, TargetManager } from '../../src/index.mts';
import { FakeSshClient, type TargetScenario } from '../../src/testing/index.mts';
import { runNodeFileContract } from '../../src/testing/node-file-contract.mts';
import { runTargetContract } from '../../src/testing/target-contract-suite.mts';
import { APP_URL, appPlatformWorld } from '../support/app-platform.mts';
import { nodeFilesClient } from '../support/node-files-host.mts';
import { loadFixture, routes } from '../support/replay.mts';
import { arrangeHosts, awsWorld, composeConfig, composeWorld, noSleep, OTHER_DIGEST } from '../support/worlds.mts';

const APP_ID = APP_URL.split('/').at(-1) as string;

/** The container port of the web service in the contract project. */
const WEB_PORT = 3000;

function arrangeFake(d: DeployTarget, s: TargetScenario): void {
  const fake = d as FakeTarget;
  fake.pullAs = s === 'mismatch' ? OTHER_DIGEST : null;
  fake.unhealthy.clear();
  fake.onceExit = s === 'once-exit' ? 3 : 0;
  if (s === 'unhealthy') fake.unhealthy.add([...fake.nodes.keys()][1] as string);
}

describe('fake target', () => {
  runTargetContract(() => new FakeTarget(), { arrange: arrangeFake });
});

describe('compose-ssh target (fake SSH hosts)', () => {
  const worlds = new WeakMap<DeployTarget, FakeSshClient>();
  runTargetContract(
    () => {
      const { target, ssh } = composeWorld();
      worlds.set(target, ssh);
      return target;
    },
    { arrange: (d, s) => arrangeHosts(worlds.get(d)!, s) },
  );
});

describe('digitalocean target (recorded API, fake SSH hosts)', () => {
  const fixture = loadFixture('target', 'digitalocean');
  const worlds = new WeakMap<DeployTarget, FakeSshClient>();
  runTargetContract(
    () => {
      const ssh = new FakeSshClient(['203.0.113.41', '203.0.113.42', '203.0.113.43']);
      const target = new DigitaloceanTarget(
        { ...fixture.config, target: 'do', project: 'app', services: { web: { port: WEB_PORT, health: '/health' } }, health: { attempts: 2, intervalMs: 0 } },
        { fetch: routes(fixture, 'fleet'), ssh, sleep: noSleep },
      );
      worlds.set(target, ssh);
      return target;
    },
    { arrange: (d, s) => arrangeHosts(worlds.get(d)!, s) },
  );
});

describe('digitalocean-app target (App Platform in memory, recorded answer shapes)', () => {
  runTargetContract(() => new DigitaloceanAppTarget({ token: 'dop_v1_sekret', appId: APP_ID, target: 'app' }, { fetch: appPlatformWorld().fetch, sleep: noSleep }));
});

describe('aws target, fargate (fake Terraform, fake ECS)', () => {
  runTargetContract(() => awsWorld().target);
});

describe('project target registered with TargetManager.extend', () => {
  const targets = new TargetManager({ default: 'fake', drivers: {} }, createContainer()).extend('vm-pool', (cfg) => new FakeTarget({ ...cfg, nodes: ['pool-1', 'pool-2', 'pool-3'] }));
  let built = 0;
  // forTarget builds each target name once, and every contract case needs a new target.
  runTargetContract(() => targets.forTarget(`pool-${++built}`, 'vm-pool', { target: 'pool' }), { arrange: arrangeFake });
});

describe('compose-ssh target node files (fake SSH hosts)', () => {
  runNodeFileContract(() => new ComposeSshTarget(composeConfig(), { ssh: nodeFilesClient(['h1', 'h2', 'h3']), sleep: noSleep }), { node: 'app-1' });
});

describe('ssh-nodes target node files (fake SSH hosts)', () => {
  runNodeFileContract(() => new SshNodesTarget({ privateKey: 'ssh-key', target: 'gateways', nodes: [{ name: 'gw1', host: 'h1' }] }, { ssh: nodeFilesClient(['h1']) }), { node: 'gw1' });
});
