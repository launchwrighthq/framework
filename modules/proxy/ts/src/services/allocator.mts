// `assign()`: the allocation steps on the pool tables.
import type { Db } from '@launchwrighthq/db';
import { type Clock, type EventBus, LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import { type FaultScope, type ProxyEndpoint, ProxyFault } from '../drivers/proxy/contract.mts';
import { type AssignmentChangedPayload, assignmentCreated, assignmentReleased } from '../events.mts';
import type { AssignmentRow, AssignmentStore, ReleaseReason, ReleasedRow } from './assignment-store.mts';
import type { BreakerState, CircuitBreaker, Passage } from './breaker.mts';
import type { ClaimCandidate, ClaimFilter } from './claim.mts';
import { endpointOf, type ExitRow, type ExitValues, type SecretBox, valuesOf } from './exit-rows.mts';
import type { ExitStore } from './exit-store.mts';
import type { ProxyProfiles } from './profiles.mts';
import { type Candidate, rankCandidates } from './rank.mts';
import type { TaskRoute } from './routes.mts';

/** One live use of an exit by one holder in one task. */
export interface Assignment {
  id: number;
  holder: string;
  task: string;
  profile: string;
  /** The `proxy.exits` row id: `<profile>:<external_id>`. */
  exitId: string;
  exit: ProxyEndpoint;
  assignedAt: Date;
  /** The end of a minted session. */
  expiresAt?: Date;
}

/** One profile of the chain that gave no exit, and why. */
export interface Attempt {
  profile: string;
  outcome: 'blocked' | 'empty' | FaultScope;
  reason: string;
}

export interface AssignRequest {
  country?: string | undefined;
  subject?: string | undefined;
}

export interface AllocatorDeps {
  store: AssignmentStore;
  exits: ExitStore;
  profiles: ProxyProfiles;
  breaker: CircuitBreaker;
  box: SecretBox;
  clock: Clock;
  log?: Logger | undefined;
  claimFilter: ClaimFilter;
  events?: Pick<EventBus, 'emit'> | undefined;
  /** The caller's transaction of `store` and `exits`. Each event joins it. */
  tx?: Db | undefined;
}

/** A live row that `assign` replaces or releases, and why. */
interface Dropped {
  row: AssignmentRow;
  reason: ReleaseReason;
}

/** Country codes outside the centroid table that this process has logged. */
const loggedCountries = new Set<string>();

/** The payload of `assignmentCreated` (reason null) and of `assignmentReleased`. */
export function changedPayload(row: ReleasedRow, reason: ReleaseReason | null): AssignmentChangedPayload {
  return { assignmentId: row.id, holder: row.holder, task: row.task, exitId: row.exitId, reason };
}

export function assignmentOf(row: AssignmentRow, exit: ExitRow, box: SecretBox): Assignment {
  return {
    id: row.id,
    holder: row.holder,
    task: row.task,
    profile: exit.profile,
    exitId: exit.id,
    exit: endpointOf(exit, box),
    assignedAt: row.assignedAt,
    ...(exit.expiresAt !== null ? { expiresAt: exit.expiresAt } : {}),
  };
}

export class Allocator {
  constructor(private readonly d: AllocatorDeps) {}

  /** The allocation steps. A lost race throws; the pool retries once. */
  async assign(route: TaskRoute, holder: string, req: AssignRequest): Promise<Assignment | null> {
    const { store, box, clock } = this.d;
    const now = clock.date();
    const live = await store.live(route.task, holder);
    let dropped: Dropped | undefined;
    let sameCountry: string | undefined;
    if (live) {
      const reason = await this.dropReason(live.exit, route, req.subject, now);
      if (reason === undefined) return assignmentOf(live.assignment, live.exit, box);
      dropped = { row: live.assignment, reason };
      if (reason === 'exit_expired') sameCountry = live.exit.country ?? undefined;
    }
    const old = dropped && { id: dropped.row.id, reason: dropped.reason };
    const target = req.country ?? sameCountry ?? route.country;
    const states = new Map<string, BreakerState>();
    for (const p of route.chain) states.set(p, await this.d.breaker.state(p));
    const attempts: Attempt[] = [];
    const excluded = new Set<string>();
    for (const p of route.chain) {
      if (states.get(p) !== 'open') continue;
      excluded.add(p);
      attempts.push({ profile: p, outcome: 'blocked', reason: 'the breaker is open after a PROVIDER fault' });
    }
    const candidates = await this.candidates(route, holder, req.subject, now);
    const previousIp = await store.previousIp(route.task, holder);
    for (;;) {
      const ranking = rankCandidates({
        candidates: candidates.filter((c) => !excluded.has(c.profile)),
        chain: route.chain,
        target,
        strictCountry: route.strictCountry,
        previousIp,
      });
      this.logUnknown(ranking.unknown);
      const winner = ranking.ranked[0];
      if (winner === undefined) break;
      const country = winner.country ?? ranking.country;
      const passage: Passage = states.get(winner.profile) === 'half-open' ? await this.d.breaker.acquire(winner.profile) : 'pass';
      if (passage === 'blocked') {
        excluded.add(winner.profile);
        attempts.push({ profile: winner.profile, outcome: 'blocked', reason: 'another caller holds the half-open probe' });
        continue;
      }
      let mint: { values: ExitValues; endpoint: ProxyEndpoint } | undefined;
      let exitId = winner.exitId;
      if (exitId === null) {
        try {
          mint = await this.mint(winner.profile, route.task, holder, country, req.subject, now);
        } catch (err) {
          if (!(err instanceof ProxyFault)) throw err;
          await this.d.breaker.report(winner.profile, err.scope);
          excluded.add(winner.profile);
          attempts.push({ profile: winner.profile, outcome: err.scope, reason: err.message });
          continue;
        }
        exitId = mint.values.id as string;
      }
      const endpoint = mint?.endpoint ?? endpointOf(await this.exitRow(exitId), box);
      if (passage === 'probe' && !(await this.probePasses(winner.profile, endpoint, attempts))) {
        excluded.add(winner.profile);
        continue;
      }
      const { row, oldReleased } = await store.write({ task: route.task, holder, exitId, ...(mint ? { mint: mint.values } : {}), maxPerExit: route.maxPerExit, old, now });
      if (dropped && oldReleased) await this.d.events?.emit(assignmentReleased, changedPayload(dropped.row, dropped.reason), { tx: this.d.tx });
      await this.d.events?.emit(assignmentCreated, changedPayload(row, null), { tx: this.d.tx });
      return assignmentOf(row, await this.exitRow(exitId), box);
    }
    return this.none(route, holder, dropped, attempts, target, now);
  }

  /** Step 2: why a live assignment must go, or undefined when it stays. */
  private async dropReason(exit: ExitRow, route: TaskRoute, subject: string | undefined, now: Date): Promise<ReleaseReason | undefined> {
    if (!exit.valid) return 'exit_invalid';
    if (exit.expiresAt !== null && exit.expiresAt.getTime() <= now.getTime()) return 'exit_expired';
    if (!route.chain.includes(exit.profile)) return 'chain_changed';
    if (await this.d.store.banned(exit.id, route.task, subject)) return 'banned';
    return undefined;
  }

  /** Step 4: the exits of the inventory profiles that pass the claim filter, and one session per gateway profile. */
  private async candidates(route: TaskRoute, holder: string, subject: string | undefined, now: Date): Promise<Candidate[]> {
    const { profiles } = this.d;
    const inventory = route.chain.filter((p) => profiles.isInventory(p));
    const rows = await this.d.store.candidates(route.task, inventory, subject, now);
    const ctx = { route, holder, subject, now };
    const out: Candidate[] = rows
      .map((r): ClaimCandidate => ({ exitId: r.exit.id, profile: r.exit.profile, country: r.exit.country, exitIp: r.exit.exitIp, load: r.load, lastSeenAt: r.exit.lastSeenAt }))
      .filter((c) => this.d.claimFilter(c, ctx));
    for (const p of route.chain.filter((name) => !inventory.includes(name))) {
      out.push({ exitId: null, profile: p, country: null, serves: profiles.get(p).countries ?? null, exitIp: null, load: 0, lastSeenAt: null });
    }
    return out;
  }

  /** A sticky session of a gateway or mobile profile, as the values of a new exit row. */
  private async mint(
    profile: string,
    task: string,
    holder: string,
    country: string | undefined,
    subject: string | undefined,
    now: Date,
  ): Promise<{ values: ExitValues; endpoint: ProxyEndpoint }> {
    const driver = this.d.profiles.get(profile);
    const exclude = await this.d.store.takenSessions(profile, task, subject, now);
    const lease = await driver.lease(holder, { sticky: true, ...(country !== undefined ? { country } : {}), exclude });
    // The row holds the session from now on, so the driver forgets it.
    await driver.release(lease);
    return { values: valuesOf(lease.proxy, this.d.box, { plan: driver.plan, expiresAt: lease.expiresAt, now }), endpoint: lease.proxy };
  }

  /** The half-open probe of a profile, on the exit of the winner. Reports the outcome to the breaker. */
  private async probePasses(profile: string, endpoint: ProxyEndpoint, attempts: Attempt[]): Promise<boolean> {
    const result = await this.d.profiles.get(profile).probe(endpoint);
    await this.d.breaker.report(profile, result.ok ? 'ok' : (result.fault ?? 'TRANSIENT'));
    if (!result.ok) attempts.push({ profile, outcome: result.fault ?? 'TRANSIENT', reason: result.reason ?? 'the half-open probe failed' });
    return result.ok;
  }

  private async exitRow(id: string): Promise<ExitRow> {
    const row = await this.d.exits.get(id);
    if (row === undefined) throw new LaunchwrightError('proxy.exit.unknown', `No proxy exit ${id}`, { context: { exit: id } });
    return row;
  }

  /** Step 10: releases the dropped row and answers null, or throws `proxy.unavailable`. */
  private async none(route: TaskRoute, holder: string, dropped: Dropped | undefined, attempts: Attempt[], country: string | undefined, now: Date): Promise<null> {
    if (dropped && (await this.d.store.releaseRow(dropped.row.id, dropped.reason, now))) {
      await this.d.events?.emit(assignmentReleased, changedPayload(dropped.row, dropped.reason), { tx: this.d.tx });
    }
    for (const p of route.chain) {
      if (attempts.some((a) => a.profile === p)) continue;
      attempts.push({ profile: p, outcome: 'empty', reason: country !== undefined ? `no free exit in ${country} or a near country` : 'no free exit' });
    }
    if (!route.required) return null;
    const scope: FaultScope = attempts.every((a) => a.outcome === 'blocked' || a.outcome === 'PROVIDER') ? 'PROVIDER' : 'TRANSIENT';
    throw new ProxyFault('proxy.unavailable', `No proxy profile of task "${route.task}" gave an exit (tried ${route.chain.join(', ')})`, scope, {
      context: { task: route.task, holder, ...(country !== undefined ? { country } : {}), attempts },
    });
  }

  private logUnknown(codes: string[]): void {
    for (const code of codes) {
      if (loggedCountries.has(code)) continue;
      loggedCountries.add(code);
      this.d.log?.warn('proxy.geo.unknown', { country: code });
    }
  }
}
