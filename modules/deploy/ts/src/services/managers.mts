import { type Container, type DriverFactory, LaunchwrightError, Manager, type ManagerConfig, messageOf } from '@launchwrighthq/kernel';
import { DeferredAwsServerProvider } from './aws-server-deferred.mts';
import { FakeRunStore } from '../drivers/run-store/fake.mts';
import { GitRunStore } from '../drivers/run-store/git.mts';
import { LocalRunStore, type LocalRunStoreDeps } from '../drivers/run-store/local.mts';
import { S3RunStore } from '../drivers/run-store/s3.mts';
import type { RunStore } from '../drivers/run-store/contract.mts';
import { ContaboServerProvider } from '../drivers/server/contabo.mts';
import type { ServerProvider } from '../drivers/server/contract.mts';
import { DigitaloceanServerProvider } from '../drivers/server/digitalocean.mts';
import { FakeServerProvider } from '../drivers/server/fake.mts';
import { CommandStep } from '../drivers/step/command.mts';
import { ComputeStep, deployComputeTargets } from '../drivers/step/compute.mts';
import type { DeployStep } from '../drivers/step/contract.mts';
import { FakeStep } from '../drivers/step/fake.mts';
import { deployHostEnvService, HostEnvStep } from '../drivers/step/host-env.mts';
import { deployHostScriptService, HostScriptStep } from '../drivers/step/host-script.mts';
import { ImagesStep } from '../drivers/step/images.mts';
import { InfraStep } from '../drivers/step/infra.mts';
import { MigrateStep } from '../drivers/step/migrate.mts';
import { TailscaleStep } from '../drivers/step/network.mts';
import { deployPrepareService, PrepareStep } from '../drivers/step/prepare.mts';
import { ReleaseStep } from '../drivers/step/release.mts';
import { VerifyStep } from '../drivers/step/verify.mts';
import { HetznerServerProvider } from '../drivers/server/hetzner.mts';
import { DeferredAwsTarget } from './aws-target-deferred.mts';
import { ComposeSshTarget } from '../drivers/target/compose-ssh.mts';
import type { DeployTarget } from '../drivers/target/contract.mts';
import { DigitaloceanTarget } from '../drivers/target/digitalocean.mts';
import { DigitaloceanAppTarget } from '../drivers/target/digitalocean-app.mts';
import { FakeTarget } from '../drivers/target/fake.mts';
import { SshNodesTarget } from '../drivers/target/ssh-nodes.mts';
import { DEPLOY } from '../tokens.mts';

type Cfg = Record<string, unknown>;

/**
 * The deploy target drivers. `deploy.target.drivers.<driver>` holds the driver's credentials, which
 * boot checks. forTarget() builds one target of `deploy/targets.toml`: the driver's credentials
 * plus the target's settings.
 */
export class TargetManager extends Manager<DeployTarget> {
  protected readonly kind = 'deploy.target';
  protected readonly drivers: Record<string, DriverFactory<DeployTarget>> = {
    'compose-ssh': (cfg: Cfg) => new ComposeSshTarget(cfg),
    aws: (cfg: Cfg) => new DeferredAwsTarget(cfg),
    digitalocean: (cfg: Cfg) => new DigitaloceanTarget(cfg),
    'digitalocean-app': (cfg: Cfg) => new DigitaloceanAppTarget(cfg),
    fake: (cfg: Cfg) => new FakeTarget(cfg),
    'ssh-nodes': (cfg: Cfg) => new SshNodesTarget(cfg),
  };
  private readonly added = new Map<string, DriverFactory<DeployTarget>>();
  private readonly targets = new Map<string, DeployTarget>();

  override extend(name: string, f: DriverFactory<DeployTarget>): this {
    this.added.set(name, f);
    this.targets.clear();
    return super.extend(name, f);
  }

  /** One target, built once per name. Throws `deploy.target.config` that names the target and the key. */
  forTarget(name: string, driver: string, settings: Cfg): DeployTarget {
    const cached = this.targets.get(name);
    if (cached) return cached;
    const factory = this.added.get(driver) ?? (Object.hasOwn(this.drivers, driver) ? this.drivers[driver] : undefined);
    if (!factory) {
      throw new LaunchwrightError('deploy.target.driver', `target ${name} names driver ${driver}, which is not known (known: ${[...Object.keys(this.drivers), ...this.added.keys()].join(', ')})`, {
        context: { target: name, driver },
      });
    }
    let built: DeployTarget;
    try {
      built = factory({ ...(this.config.drivers?.[driver] ?? {}), ...settings }, this.container);
    } catch (cause) {
      throw targetConfigError(name, driver, cause);
    }
    this.targets.set(name, built);
    return built;
  }
}

/** `deploy.target.config` for a target whose settings or credentials fail to parse, with the key of the first issue. */
export function targetConfigError(name: string, driver: string, cause: unknown): LaunchwrightError {
  const issue = (cause as { issues?: Array<{ path?: PropertyKey[]; message?: string }> }).issues?.[0];
  const key = issue?.path?.map(String).join('.');
  return new LaunchwrightError(
    'deploy.target.config',
    `target ${name} (${driver}): ${key ? `key ${key} ` : ''}${issue?.message ?? messageOf(cause)}. Credentials sit under deploy.target.drivers.${driver}; settings under [targets.${name}].`,
    { cause, context: { target: name, driver, ...(key ? { key } : {}) } },
  );
}

/** The server providers. `deploy.server.drivers.<provider>` holds each provider's credentials. */
export class ServerManager extends Manager<ServerProvider> {
  protected readonly kind = 'deploy.server';
  protected readonly drivers = {
    hetzner: (cfg: Cfg) => new HetznerServerProvider(cfg),
    digitalocean: (cfg: Cfg) => new DigitaloceanServerProvider(cfg),
    contabo: (cfg: Cfg) => new ContaboServerProvider(cfg),
    aws: (cfg: Cfg) => new DeferredAwsServerProvider(cfg),
    fake: (cfg: Cfg) => new FakeServerProvider(cfg),
  };

  /** True when a provider of that name is configured or is the default. */
  configured(name: string): boolean {
    return name === this.config.default || Object.hasOwn(this.config.drivers ?? {}, name);
  }
}

/**
 * The deploy step kinds. A project adds a kind with extend() in a provider. forStep() builds a new
 * step for each run from the settings of its entry in `deploy/environments.toml`. It never caches,
 * because the entry decides the settings, and a `driver` setting belongs to the step.
 */
export class DeployStepManager extends Manager<DeployStep> {
  protected readonly kind = 'deploy.step';
  protected readonly drivers: Record<string, DriverFactory<DeployStep>> = {
    network: (cfg: Cfg) => new TailscaleStep(cfg),
    infra: (cfg: Cfg) => new InfraStep(cfg),
    images: (cfg: Cfg, c) => new ImagesStep(cfg, { stack: (t, scope) => c.get(DEPLOY).hasStack(t, scope) }),
    migrate: (cfg: Cfg, c) => new MigrateStep(cfg, { stack: (t, scope) => c.get(DEPLOY).hasStack(t, scope) }),
    prepare: (cfg: Cfg, c) => new PrepareStep(cfg, { targets: deployPrepareService(c.get(DEPLOY)) }),
    release: (cfg: Cfg, c) => new ReleaseStep(cfg, { deploy: c.get(DEPLOY) }),
    verify: (cfg: Cfg, c) => new VerifyStep(cfg, { status: async (t, scope) => (await c.get(DEPLOY).status(t, scope)).nodes, stack: (t, scope) => c.get(DEPLOY).hasStack(t, scope) }),
    command: (cfg: Cfg) => new CommandStep(cfg),
    'host-script': (cfg: Cfg, c) => new HostScriptStep(cfg, { targets: deployHostScriptService(c.get(DEPLOY)) }),
    compute: (cfg: Cfg, c) => new ComputeStep(cfg, { targets: deployComputeTargets(c.get(DEPLOY)) }),
    'host-env': (cfg: Cfg, c) => new HostEnvStep(cfg, { targets: deployHostEnvService(c.get(DEPLOY), c) }),
    fake: (cfg: Cfg) => new FakeStep(cfg),
  };
  private readonly added = new Map<string, DriverFactory<DeployStep>>();

  override extend(kind: string, f: DriverFactory<DeployStep>): this {
    this.added.set(kind, f);
    return super.extend(kind, f);
  }

  /** The step kinds that forStep() knows. */
  kinds(): string[] {
    return [...new Set([...Object.keys(this.drivers), ...this.added.keys()])].sort();
  }

  /**
   * A new step of `kind`. Throws `deploy.step.kind` for an unknown kind, and `deploy.step.config`
   * that names the environment, the step and the first bad setting.
   */
  forStep(environment: string, name: string, kind: string, settings: Cfg): DeployStep {
    const factory = this.added.get(kind) ?? (Object.hasOwn(this.drivers, kind) ? this.drivers[kind] : undefined);
    if (!factory) {
      throw new LaunchwrightError('deploy.step.kind', `environment ${environment} step ${name} names kind ${kind}, which is not known (known: ${this.kinds().join(', ')}). A provider adds a kind with DeployStepManager.extend.`, {
        context: { environment, step: name, kind },
      });
    }
    try {
      return factory(settings, this.container);
    } catch (cause) {
      const issue = (cause as { issues?: Array<{ path?: PropertyKey[]; message?: string }> }).issues?.[0];
      const key = issue?.path?.map(String).join('.');
      throw new LaunchwrightError('deploy.step.config', `environment ${environment} step ${name} (${kind}): ${key ? `setting ${key} ` : ''}${issue?.message ?? messageOf(cause)}`, {
        cause,
        context: { environment, step: name, kind, ...(key ? { key } : {}) },
      });
    }
  }
}

/** What the run store drivers need of a run: the git of the project and its root. */
export type RunStoreDeps = LocalRunStoreDeps;

/**
 * The run stores of `lw deploy run`, from config section `deploy.runStore`. A run builds its own
 * manager, because the git of the run decides where the `git` and `local` stores write. driver()
 * gives the store of `deploy.runStore.default`.
 */
export class RunStoreManager extends Manager<RunStore> {
  protected readonly kind = 'deploy.runStore';
  protected readonly drivers: Record<string, DriverFactory<RunStore>> = {
    git: (cfg: Cfg) => new GitRunStore(this.deps.git, cfg),
    local: (cfg: Cfg) => new LocalRunStore(cfg, this.deps),
    s3: (cfg: Cfg) => new S3RunStore(cfg),
    fake: (cfg: Cfg) => new FakeRunStore(cfg),
  };

  constructor(
    config: ManagerConfig,
    container: Container,
    private readonly deps: RunStoreDeps,
  ) {
    super(config, container);
  }
}
