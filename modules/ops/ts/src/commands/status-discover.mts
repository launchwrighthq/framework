// `lw ops status --discover`: the probe accounts that the status app builds from the project config.
// Each line names the account, its probe driver, its source and the env keys it reads. No value.
import { accountName } from '../services/managers.mts';
import { discoverAccounts, type DiscoveredAccount } from '../status/services/discover.mts';
import { planDiscovery } from '../status/services/discovered.mts';

function record(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function names(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
}

/** The explicit account names of the raw section `ops`. */
function explicitAccounts(ops: unknown): string[] {
  const accounts = record(record(ops).status).accounts;
  if (!Array.isArray(accounts)) return [];
  return accounts.flatMap((a) => {
    const { driver, label } = record(a);
    return typeof driver === 'string' && typeof label === 'string' ? [accountName({ driver, label })] : [];
  });
}

function keysOf(a: DiscoveredAccount): string {
  const refs = new Set(Object.values(a.refs));
  return a.keys.map((k) => (refs.has(k) ? `${k} (secrets store)` : k)).join(', ');
}

/**
 * The lines of `lw ops status --discover` for the raw project config sections. A line ends with the
 * state: `probe`, `skipped by opsStatus.skip`, `replaced by ops.status.accounts`, or the keys
 * that the source config holds no value for.
 */
export function discoverLines(config: Record<string, unknown> | undefined): string[] {
  const sections = config ?? {};
  const status = record(sections.opsStatus);
  if (status.discover === false) return ['discovery is off (opsStatus.discover is false)'];
  const found = discoverAccounts((name) => sections[name]);
  if (found.length === 0) return ['no supplier driver in the project config gives a probe account'];
  const plan = planDiscovery(found, explicitAccounts(sections.ops), names(status.skip));
  const state = (a: DiscoveredAccount): string => {
    if (plan.overridden.includes(a)) return 'replaced by ops.status.accounts';
    if (plan.skipped.includes(a)) return 'skipped by opsStatus.skip';
    if (plan.incomplete.includes(a)) return `no value for ${a.missing.join(', ')}`;
    return 'probe';
  };
  return found.map((a) => `${a.name}  ${a.source}  ${keysOf(a)}  ${state(a)}`);
}
