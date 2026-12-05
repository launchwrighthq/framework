import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { DeployService } from '../../services/deployer.mts';
import { fixedNodes } from '../../services/targets.mts';
import type { DeployTarget, NodePreparer, RegistryLogin } from '../target/contract.mts';
import { type DeployStep, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult } from './contract.mts';

export const prepareStepConfig = z.strictObject({
  /** The registry that the nodes pull from. */
  registry: z.string().min(1).default('ghcr.io'),
  /** Logs each node in to the registry with `GHCR_USER` and `GHCR_READ_TOKEN`. False for public images. */
  login: z.boolean().default(true),
});

/** The nodes of the targets that the prepare step reaches. */
export interface PrepareService {
  /** The driver and the fixed node names of target `name`, or null when its driver lacks the `prepare` capability. */
  nodesOf(name: string): Promise<{ driver: NodePreparer; nodes: string[] } | null>;
}

/** The prepare service over the targets of the deploy service. */
export function deployPrepareService(deploy: Pick<DeployService, 'target' | 'file'>): PrepareService {
  return {
    async nodesOf(name) {
      const t = await deploy.target(name);
      if (!t.driver.supports('prepare')) return null;
      const d = t.driver as DeployTarget & Partial<NodePreparer>;
      if (typeof d.nodeReady !== 'function' || typeof d.prepareNode !== 'function' || typeof d.registryLogin !== 'function') {
        throw new LaunchwrightError('deploy.step.prepare.driver', `target ${name} (${t.entry.driver}) has the prepare capability and lacks nodeReady, prepareNode or registryLogin`, {
          context: { target: name, driver: t.entry.driver },
        });
      }
      return { driver: d as NodePreparer, nodes: fixedNodes(await deploy.file(), t.entry).map((n) => n.name) };
    },
  };
}

/** The work on one node. */
interface NodeWork {
  target: string;
  node: string;
  driver: NodePreparer;
  install: boolean;
  login: boolean;
}

/**
 * The `prepare` step. For each target with the `prepare` capability, in the environment order, the
 * plan checks each fixed node: the pinned Docker and the target folder, and the registry login for
 * pulls. The apply installs Docker where it is missing and logs the node in with the read token.
 */
export class PrepareStep extends BaseDriver implements DeployStep {
  private readonly cfg: z.infer<typeof prepareStepConfig>;
  private readonly targets: PrepareService;
  private work: NodeWork[] = [];

  constructor(settings: Record<string, unknown>, opts: { targets: PrepareService }) {
    super('prepare', STEP_SPEC_VERSION, []);
    this.cfg = prepareStepConfig.parse(settings);
    this.targets = opts.targets;
  }

  requires(): string[] {
    return ['DEPLOY_SSH_KEY', 'DEPLOY_HOST_KEYS', ...(this.cfg.login ? ['GHCR_USER', 'GHCR_READ_TOKEN'] : [])];
  }

  private loginOf(ctx: RunContext): RegistryLogin {
    return { registry: this.cfg.registry, user: ctx.env.GHCR_USER ?? '', token: ctx.env.GHCR_READ_TOKEN ?? '' };
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    this.work = [];
    for (const target of ctx.targets) {
      const found = await this.targets.nodesOf(target);
      if (found === null) {
        ctx.log(`${target}: the driver prepares no node`);
        continue;
      }
      for (const node of found.nodes) {
        const install = !(await found.driver.nodeReady(node));
        const login = this.cfg.login && (await found.driver.registryLogin(node, this.loginOf(ctx), true)) === 'login';
        ctx.log(`${target}/${node}: ${install ? 'install Docker' : 'Docker ready'}, ${login ? `log in to ${this.cfg.registry}` : 'login current'}`);
        this.work.push({ target, node, driver: found.driver, install, login });
      }
    }
    const todo = this.work.filter((w) => w.install || w.login);
    return {
      state: todo.length > 0 ? 'planned' : 'unchanged',
      summary: todo.length > 0 ? `prepare ${todo.map((w) => `${w.target}/${w.node}`).join(', ')}` : 'every node is ready',
      record: { nodes: Object.fromEntries(todo.map((w) => [`${w.target}/${w.node}`, [w.install ? 'install' : '', w.login ? 'login' : ''].filter(Boolean).join(', ')])) },
    };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const done: string[] = [];
    for (const w of this.work) {
      if (w.install) {
        const r = await w.driver.prepareNode(w.node);
        ctx.log(`${w.target}/${w.node}: ${r.outcome}, ${r.engine}, compose ${r.compose}`);
      }
      if (w.login) {
        await w.driver.registryLogin(w.node, this.loginOf(ctx), false);
        ctx.log(`${w.target}/${w.node}: logged in to ${this.cfg.registry}`);
      }
      if (w.install || w.login) done.push(`${w.target}/${w.node}`);
    }
    return { state: 'changed', summary: `prepared ${done.join(', ')}` };
  }
}
