// Joins the discovered accounts to the status probe manager, before the ops boot builds each probe.
import { BaseDriver, type Container, LaunchwrightError } from '@launchwrighthq/kernel';
import { type OpsConfig, type StatusAccount } from '../../config.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from '../../drivers/status/contract.mts';
import { accountName, StatusManager } from '../../services/managers.mts';
import { ProjectStatusProbe, type StatusProbeDef } from './adapters.mts';
import type { DiscoveredAccount } from './discover.mts';

/** Reads one secret by its key. Undefined when the store holds no value. */
export type SecretRead = (key: string) => Promise<string | undefined>;

/** Holds the place of a secret field while the manager reads the capabilities of a probe. */
const PLACEHOLDER = 'secret-from-the-store';

/**
 * A probe whose credential the secrets store gives at each probe, such as the `keyRef` of an llm
 * profile. A missing secret rejects with `ops.status.auth`; the message names the secret key only.
 */
export class SecretRefProbe extends BaseDriver implements StatusProbe {
  constructor(
    private readonly account: string,
    private readonly refs: Record<string, string>,
    private readonly build: (filled: Record<string, unknown>) => StatusProbe,
    private readonly read: SecretRead,
  ) {
    const probe = build(Object.fromEntries(Object.keys(refs).map((field) => [field, PLACEHOLDER])));
    super(probe.name, STATUS_SPEC_VERSION, [...probe.capabilities]);
  }

  async probe(): Promise<StatusReading> {
    const filled: Record<string, unknown> = {};
    for (const [field, key] of Object.entries(this.refs)) {
      const value = await this.read(key);
      if (value === undefined || value === '') {
        throw new LaunchwrightError('ops.status.auth', `${this.account}: the secrets store has no value for ${key}`, {
          context: { supplier: this.name, account: this.account, key },
        });
      }
      filled[field] = value;
    }
    return this.build(filled).probe();
  }
}

/** Which discovered accounts join, and why the others do not. */
export interface DiscoveryPlan {
  joined: DiscoveredAccount[];
  /** An entry of `ops.status.accounts` with the same name wins. */
  overridden: DiscoveredAccount[];
  skipped: DiscoveredAccount[];
  /** The source config holds no value for a required field. */
  incomplete: DiscoveredAccount[];
}

/** Sorts the discovered accounts by the explicit accounts and `opsStatus.skip`. */
export function planDiscovery(found: DiscoveredAccount[], explicit: readonly string[], skip: readonly string[]): DiscoveryPlan {
  const plan: DiscoveryPlan = { joined: [], overridden: [], skipped: [], incomplete: [] };
  for (const a of found) {
    if (explicit.includes(a.name)) plan.overridden.push(a);
    else if (skip.includes(a.name)) plan.skipped.push(a);
    else if (a.missing.length > 0) plan.incomplete.push(a);
    else plan.joined.push(a);
  }
  return plan;
}

/** `ops.status` with the joined accounts added and every name of `skip` taken out. */
export function statusWithAccounts(status: OpsConfig['status'], joined: DiscoveredAccount[], skip: readonly string[]): OpsConfig['status'] {
  const added: StatusAccount[] = joined.map((a) => ({ driver: a.driver, label: a.label, ...a.config }));
  return {
    ...status,
    drivers: Object.fromEntries(Object.entries(status.drivers).filter(([name]) => !skip.includes(name))),
    accounts: [...status.accounts.filter((a) => !skip.includes(accountName(a))), ...added],
  };
}

/**
 * A status manager over `status`, the discovered accounts and the project probes. An account with
 * a secret field gets a `SecretRefProbe` that a second manager builds the real probe for, with the
 * secret filled in. A project probe that `ops.status.drivers` does not name runs on `{}`.
 */
export function managerWithAccounts(
  status: OpsConfig['status'],
  joined: DiscoveredAccount[],
  skip: readonly string[],
  c: Container,
  read: SecretRead,
  probes: readonly StatusProbeDef[] = [],
): StatusManager {
  const config = statusWithAccounts(status, joined, skip);
  const own = probes.filter((p) => !skip.includes(p.name));
  for (const p of own) config.drivers[p.name] ??= {};
  const manager = new StatusManager(config, c);
  for (const p of own) manager.extend(p.name, (cfg) => new ProjectStatusProbe(p, cfg));
  const withRefs = joined.filter((a) => Object.keys(a.refs).length > 0);
  if (withRefs.length === 0) return manager;
  const builder = new StatusManager(config, c);
  for (const a of withRefs) manager.extend(a.name, () => new SecretRefProbe(a.name, a.refs, (filled) => builder.build(a.name, filled), read));
  return manager;
}
