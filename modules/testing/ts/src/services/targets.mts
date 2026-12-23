// The test targets of a project: the driver manager and the choice of a target.
import { type Clock, type Container, createContainer, type DriverFactory, Manager } from '@launchwrighthq/kernel';
import type { TestingConfig } from '../config.mts';
import { ActionsTarget } from '../drivers/target/actions.mts';
import type { TestTarget } from '../drivers/target/contract.mts';
import { DevboxRunpodTarget } from '../drivers/target/devbox-runpod.mts';
import { DevboxSshTarget } from '../drivers/target/devbox-ssh.mts';
import { devboxHere, type Exec } from '../drivers/target/devbox-client.mts';
import { FakeTarget } from '../drivers/target/fake.mts';
import { type LocalCommand, LocalTarget } from '../drivers/target/local.mts';

/** What the targets use besides their config. Tests replace each. */
export interface TargetDeps {
  /** Runs `lw test --direct` for the `local` target of a project with no devbox client. */
  local?: LocalCommand;
  /** Starts the devbox client, git and gh. */
  exec?: Exec;
  /** The waits of the `actions` target between two polls. */
  clock?: Clock;
}

/** The test targets. `driver(name)` builds one; a project adds more with `extend()`. */
export class TestTargetManager extends Manager<TestTarget> {
  protected readonly kind = 'testing.target';
  // The key order is the order of `names()`, so of `lw test targets list`.
  protected readonly drivers = {
    local: (cfg: Record<string, unknown>) => new LocalTarget(cfg, this.deps),
    'devbox-ssh': (cfg: Record<string, unknown>) => new DevboxSshTarget(cfg, this.deps),
    'devbox-runpod': (cfg: Record<string, unknown>) => new DevboxRunpodTarget(cfg, this.deps),
    actions: (cfg: Record<string, unknown>) => new ActionsTarget(cfg, this.deps),
    fake: (cfg: Record<string, unknown>) => new FakeTarget(cfg),
  };
  private readonly added: string[] = [];

  constructor(config: ConstructorParameters<typeof Manager<TestTarget>>[0], container: Container, private readonly deps: TargetDeps = {}) {
    super(config, container);
  }

  override extend(name: string, f: DriverFactory<TestTarget>): this {
    if (!Object.hasOwn(this.drivers, name) && !this.added.includes(name)) this.added.push(name);
    return super.extend(name, f);
  }

  /** The name of every target: the built-in ones, then those that `extend()` added. */
  names(): string[] {
    return [...Object.keys(this.drivers), ...this.added];
  }
}

/** The manager of the `testing.targets` config: each devbox target gets the shared `devbox` client settings. */
export function targetManager(cfg: TestingConfig, deps: TargetDeps = {}, container: Container = createContainer()): TestTargetManager {
  const t = cfg.targets;
  const client = {
    ...(t.devbox?.version === undefined ? {} : { version: t.devbox.version }),
    ...(t.devbox?.command === undefined ? {} : { command: t.devbox.command }),
  };
  const drivers: Record<string, Record<string, unknown>> = {
    local: { ...client },
    fake: { ...t.fake },
    'devbox-ssh': { ...client, ...t['devbox-ssh'] },
    'devbox-runpod': { ...client, ...t['devbox-runpod'] },
    actions: { ...t.actions },
  };
  return new TestTargetManager({ default: t.default, drivers }, container, deps);
}

/**
 * The infra codes that mean this machine has no devbox to use: no client, no
 * `.devbox.env` or devbox off (64), an unreachable host (67), no target that takes the run (72).
 * A strict code has the name of its `::devbox-infra::` line, else `devbox-<code>`, so 64 and 72
 * appear under both names. A target from config falls back to this machine on one of them. A
 * target that a flag names never does.
 */
export const NO_DEVBOX_CODES: ReadonlySet<string> = new Set(['no-client', 'local-fallback', 'devbox-64', 'unreachable', 'no-target', 'devbox-72']);

/** The targets that run `lw test` as `devbox verify`, so devbox selects the steps and the test files. */
const SELECTOR_TARGETS: ReadonlySet<string> = new Set(['local', 'devbox-ssh', 'devbox-runpod']);

/** True when target `name` runs the gate as `devbox verify`. `local` does so with a devbox client and a steps file at `root`. */
export function runsVerify(name: string, root: string): boolean {
  return SELECTOR_TARGETS.has(name) && (name !== 'local' || devboxHere(root));
}

/**
 * The target of a run: the one a flag names, else `local` with `CI=true` (the CI runner is the
 * remote machine), else `targets.full` for the gate of `lw verify` and `targets.default` for `lw test`.
 */
export function pickTarget(opts: { cfg: TestingConfig; ci: boolean; use: 'test' | 'gate'; flag?: string | undefined }): string {
  if (opts.flag !== undefined) return opts.flag;
  if (opts.ci) return 'local';
  return opts.use === 'gate' ? opts.cfg.targets.full : opts.cfg.targets.default;
}
