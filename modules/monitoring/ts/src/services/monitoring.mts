import type { AppMetricsDriver } from '../drivers/app-metrics/contract.mts';
import { join, resolve } from 'node:path';
import { type DriverFactory, LaunchwrightError, Manager } from '@launchwrighthq/kernel';
import { type SafeFetch, safeFetch } from '@launchwrighthq/http';
import type { MonitoringConfig } from '../config.mts';
import { ComposeSshStackTarget, composeSshTargetConfig } from '../drivers/target/compose-ssh.mts';
import type { ApplyResult, StackTarget } from '../drivers/target/contract.mts';
import { FakeStackTarget } from '../drivers/target/fake.mts';
import { LocalStackTarget } from '../drivers/target/local.mts';
import { writeTree } from './files.mts';
import type { PeerSshClient } from './peers.mts';
import { type RenderedStack, renderStack } from './render.mts';
import type { SecretBinding } from './secrets.mts';
import type { StatusReceiver } from './status-receiver.mts';
import { checkHealth, type ServiceStatus } from './status.mts';

/** Builds the SSH client of a `compose-ssh` driver config. */
export type SshFactory = (cfg: Record<string, unknown>) => PeerSshClient;

/**
 * The deploy targets of the stack. `compose-ssh` needs the `deploy` module: the provider sets
 * `ssh` at boot when `@launchwrighthq/deploy` is installed. A project may still replace any
 * driver with extend().
 */
export class TargetManager extends Manager<StackTarget> {
  protected readonly kind = 'monitoring.targets';
  /** The SSH client factory of `compose-ssh`, or undefined when the `deploy` module is not installed. */
  ssh: SshFactory | undefined;
  protected readonly drivers: Record<string, DriverFactory<StackTarget>> = {
    fake: (cfg) => new FakeStackTarget(cfg),
    local: (cfg) => new LocalStackTarget(cfg),
    'compose-ssh': (cfg) => {
      if (this.ssh === undefined) {
        throw new LaunchwrightError('monitoring.target.deploy', 'The compose-ssh target needs the deploy module: install @launchwrighthq/deploy', {
          context: { driver: 'compose-ssh' },
        });
      }
      composeSshTargetConfig.parse(cfg);
      return new ComposeSshStackTarget(cfg, { ssh: this.ssh(cfg) });
    },
  };
}

/** Reads one secret value. The `secrets` module's store drivers fit. */
export interface SecretReader {
  get(key: string): Promise<string | undefined>;
}

export interface MonitoringDeps {
  targets: TargetManager;
  /** The secret store, or undefined when the `secrets` module is not installed. */
  secrets?: () => SecretReader | undefined;
  /** The app metrics driver of the rules. Without it, the built-in driver that `metrics.driver` names. */
  appMetrics?: () => AppMetricsDriver;
  /** The Alertmanager receiver of the status app, or undefined when the project runs none. */
  status?: () => StatusReceiver | undefined;
  fetch?: SafeFetch;
  now?: () => number;
}

export interface UpResult extends ApplyResult {
  /** The env variables it gave the target, by name. Never the values. */
  secrets: string[];
}

/** The `MONITORING` service: render the stack, write it, hand it to a target, check its health. */
export class MonitoringService {
  private readonly fetch: SafeFetch;

  constructor(
    private readonly cfg: MonitoringConfig,
    private readonly deps: MonitoringDeps,
  ) {
    this.fetch = deps.fetch ?? safeFetch;
  }

  config(): MonitoringConfig {
    return this.cfg;
  }

  render(): RenderedStack {
    const appMetrics = this.deps.appMetrics?.();
    const status = this.deps.status?.();
    return renderStack(this.cfg, { ...(appMetrics === undefined ? {} : { appMetrics }), ...(status === undefined ? {} : { status }) });
  }

  /** Writes the files to `<root>/<outDir>` and removes the ones a previous render wrote that went away. */
  async write(root: string): Promise<{ dir: string; files: string[]; secrets: SecretBinding[]; nodeAgentSecrets: SecretBinding[]; rootCertificate?: string }> {
    const stack = this.render();
    const dir = resolve(join(root, this.cfg.outDir));
    const files = await writeTree(dir, { ...stack.files, ...stack.nodeAgent.files });
    const cert = stack.rootCertificate !== undefined ? { rootCertificate: stack.rootCertificate } : {};
    return { dir, files, secrets: stack.secrets, nodeAgentSecrets: stack.nodeAgent.secrets, ...cert };
  }

  /**
   * Renders the stack, reads each secret from the store, and hands both to the target: `name`, else
   * `targets.default`. A missing secret fails before the target gets anything.
   */
  async up(name?: string): Promise<UpResult> {
    const target = name ?? this.cfg.targets.default;
    if (target === undefined) {
      throw new LaunchwrightError('monitoring.target.unset', 'No deploy target: set monitoring.targets.default, for example local or compose-ssh', {
        context: { key: 'monitoring.targets.default' },
      });
    }
    const stack = this.render();
    const env = await this.readSecrets(stack.secrets);
    const driver = this.deps.targets.driver(target);
    const result = await driver.apply({ project: stack.project, files: stack.files, env });
    return { ...result, secrets: Object.keys(env).sort() };
  }

  /** The health of each service with a health route. */
  status(): Promise<ServiceStatus[]> {
    return checkHealth(this.cfg, this.fetch, this.deps.now);
  }

  private async readSecrets(bindings: SecretBinding[]): Promise<Record<string, string>> {
    if (bindings.length === 0) return {};
    const reader = this.deps.secrets?.();
    if (reader === undefined) {
      throw new LaunchwrightError('monitoring.secrets.unavailable', `The stack reads ${bindings.length} secrets, and no secrets store is bound. Add the secrets module.`, {
        context: { keys: bindings.map((b) => b.secret) },
      });
    }
    const env: Record<string, string> = {};
    const missing: string[] = [];
    for (const b of bindings) {
      let value: string | undefined;
      try {
        value = await reader.get(b.secret);
      } catch (cause) {
        throw new LaunchwrightError('monitoring.secrets.read', `Cannot read the secrets key ${b.secret}`, { cause, context: { key: b.secret } });
      }
      if (value === undefined || value === '') missing.push(b.secret);
      else env[b.env] = value;
    }
    if (missing.length > 0) {
      throw new LaunchwrightError('monitoring.secrets.missing', `The secrets store has no value for ${missing.join(', ')}`, { context: { keys: missing } });
    }
    return env;
  }
}
