// Reads the config of the container for discovery, and replaces the status probe manager.
import { CONFIG, type Container, LaunchwrightError } from '@launchwrighthq/kernel';
import { SECRETS } from '@launchwrighthq/secrets';
import type { OpsConfig } from '../../config.mts';
import { accountName, type StatusManager } from '../../services/managers.mts';
import type { OpsStatusConfig } from '../config.mts';
import { OPS_STATUS_ADAPTERS } from './adapters.mts';
import { discoverAccounts, type SectionReader } from './discover.mts';
import { managerWithAccounts, planDiscovery } from './discovered.mts';

/** A raw section of the config store, or undefined when the project has no such section. */
export function containerSections(c: Container): SectionReader {
  const store = c.get(CONFIG);
  return (name) => {
    try {
      return store.section(name);
    } catch (err) {
      if (err instanceof LaunchwrightError && err.code === 'kernel.config.missing') return undefined;
      throw err;
    }
  };
}

/**
 * The status probe manager with the discovered accounts (`opsStatus.discover`), the project probe
 * files, and without the names of `opsStatus.skip`. Returns `manager` itself when none applies.
 */
export function withDiscovery(manager: StatusManager, c: Container): StatusManager {
  const { discover, skip } = c.get(CONFIG).section<OpsStatusConfig>('opsStatus');
  const status = c.get(CONFIG).section<OpsConfig>('ops').status;
  const found = discover ? discoverAccounts(containerSections(c)) : [];
  const { joined } = planDiscovery(found, status.accounts.map(accountName), skip);
  const probes = c.has(OPS_STATUS_ADAPTERS) ? c.get(OPS_STATUS_ADAPTERS).probes : [];
  if (joined.length === 0 && skip.length === 0 && probes.length === 0) return manager;
  return managerWithAccounts(status, joined, skip, c, (key) => c.get(SECRETS).driver().get(key), probes);
}
