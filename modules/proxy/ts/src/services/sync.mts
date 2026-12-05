// `proxy.sync`: the list of each inventory profile into `proxy.exits`.
import { type Clock, LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import { faultOf, type ProxyEndpoint } from '../drivers/proxy/contract.mts';
import type { CircuitBreaker } from './breaker.mts';
import { endpointChanged, type ExitRow, type ExitValues, exitIdOf, type SecretBox, valuesOf } from './exit-rows.mts';
import type { ExitStore } from './exit-store.mts';
import type { ProxyProfiles } from './profiles.mts';
import { scrub } from './redact.mts';

/** What one sync did to one profile. */
export interface SyncResult {
  profile: string;
  /** `listed`: rows written. `empty`: an empty list changed nothing. `failed`: the list call failed. */
  outcome: 'listed' | 'empty' | 'failed';
  listed: number;
  added: number;
  changed: number;
  invalidated: number;
  released: number;
}

export interface SyncDeps {
  profiles: ProxyProfiles;
  exits: ExitStore;
  breaker: CircuitBreaker;
  box: SecretBox;
  clock: Clock;
  log?: Logger | undefined;
}

function sameFacts(row: ExitRow, values: ExitValues): boolean {
  return row.valid && row.country === values.country && row.exitIp === values.exitIp && row.plan === values.plan;
}

export class ExitSync {
  constructor(private readonly d: SyncDeps) {}

  /** The profiles whose driver lists exits. */
  inventoryProfiles(): string[] {
    return this.d.profiles.names().filter((p) => this.d.profiles.isInventory(p));
  }

  /** Syncs one inventory profile, or every one. Throws `proxy.sync.inventory` for a profile without a list. */
  async run(profile?: string): Promise<SyncResult[]> {
    if (profile !== undefined && !this.d.profiles.isInventory(profile)) {
      throw new LaunchwrightError('proxy.sync.inventory', `Proxy profile "${profile}" has no exit list to sync; its driver mints sessions`, {
        context: { profile },
      });
    }
    const out: SyncResult[] = [];
    for (const name of profile !== undefined ? [profile] : this.inventoryProfiles()) out.push(await this.one(name));
    return out;
  }

  private async one(profile: string): Promise<SyncResult> {
    const { exits, box, clock, log } = this.d;
    const result: SyncResult = { profile, outcome: 'listed', listed: 0, added: 0, changed: 0, invalidated: 0, released: 0 };
    const driver = this.d.profiles.get(profile);
    let listed: ProxyEndpoint[];
    try {
      driver.invalidate?.();
      listed = await driver.inventory();
    } catch (err) {
      await this.d.breaker.report(profile, faultOf(err));
      log?.warn('proxy.sync.failed', { profile, fault: faultOf(err), error: scrub(messageOf(err)) });
      return { ...result, outcome: 'failed' };
    }
    await this.d.breaker.report(profile, 'ok');
    const now = clock.date();
    const rows = await exits.of(profile);
    const valid = rows.filter((r) => r.valid);
    if (listed.length === 0 && valid.length > 0) {
      log?.error('proxy.sync.empty', { profile, valid: valid.length });
      return { ...result, outcome: 'empty' };
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    const added: ExitValues[] = [];
    const changed: Array<{ values: ExitValues; bump: boolean }> = [];
    const seen: string[] = [];
    for (const proxy of listed) {
      const row = byId.get(exitIdOf(profile, proxy.id));
      const values = valuesOf(proxy, box, { plan: driver.plan, now });
      if (row === undefined) added.push(values);
      else if (endpointChanged(row, proxy, box)) changed.push({ values, bump: true });
      else if (!sameFacts(row, values)) changed.push({ values: { ...values, secret: row.secret }, bump: false });
      else seen.push(row.id);
    }
    await exits.upsert(added, changed, seen, now);
    const keep = new Set(listed.map((p) => exitIdOf(profile, p.id)));
    const dropped = valid.filter((r) => !keep.has(r.id)).map((r) => r.id);
    const released = await exits.invalidate(dropped, now);
    return { ...result, listed: listed.length, added: added.length, changed: changed.length, invalidated: dropped.length, released };
  }
}
