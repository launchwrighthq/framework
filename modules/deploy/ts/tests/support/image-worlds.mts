// In-memory worlds for the built-in steps images and verify.
import type { DeployStep, EarlierStep, NodeStatus } from '../../src/index.mts';
import { ImagesStep } from '../../src/drivers/step/images.mts';
import { VerifyStep } from '../../src/drivers/step/verify.mts';
import { SECRET_MARK } from '../../src/testing/contract.mts';
import { FakeRegistry } from '../../src/testing/fake-registry.mts';
import { stepContext } from '../../src/testing/step-contract.mts';
import { FakeGitTree, projectFiles } from './git-tree.mts';
import type { StepWorld } from './step-worlds.mts';

const REPO = 'ghcr.io/acme';
const keyValues = (step: DeployStep): Record<string, string> => Object.fromEntries(step.requires().map((k) => [k, `${k}-${SECRET_MARK}`]));
const releaseApps = async () => ({ project: 'acme', byTarget: { web: ['api', 'web'] } });

/** A pnpm project with two app images, a fake git and an empty fake registry. */
export function imagesWorld(): StepWorld {
  const git = new FakeGitTree();
  const commit = git.commit(projectFiles());
  const registry = new FakeRegistry();
  const step = new ImagesStep({ repository: REPO }, { git: () => git, registry: registry.opener(), releaseApps });
  return { step, context: (s) => stepContext({ commit, targets: ['web'], env: keyValues(s) }) };
}

/** Two released images whose nodes run them, a health URL that answers 200, and no environment tag yet. */
export function verifyWorld(): StepWorld {
  const digest = (c: string): string => `sha256:${c.repeat(64)}`;
  const images: EarlierStep = {
    name: 'images',
    kind: 'images',
    state: 'changed',
    outputs: {
      registry: 'ghcr',
      images: { api: { ref: `${REPO}/acme-api:in-${'a'.repeat(12)}`, digest: digest('1'), action: 'build' }, web: { ref: `${REPO}/acme-web:in-${'b'.repeat(12)}`, digest: digest('2'), action: 'build' } },
    },
  };
  const node: NodeStatus = { node: 'web-1', release: 'r1', digest: null, digests: { api: digest('1'), web: digest('2') }, healthy: true, containers: [] };
  const registry = new FakeRegistry();
  const step = new VerifyStep(
    { health: ['https://acme.example/healthz'] },
    { status: async () => [node], releaseApps, registry: registry.opener(), fetch: async () => new Response(null, { status: 200 }) },
  );
  const env = { GHCR_USER: `user-${SECRET_MARK}`, GHCR_TOKEN: `token-${SECRET_MARK}` };
  return { step, context: () => stepContext({ targets: ['web'], env, earlier: [images] }) };
}
