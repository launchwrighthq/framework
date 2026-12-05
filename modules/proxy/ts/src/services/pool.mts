// `ProxyPool`: one service for profiles, tasks, exits, assignments and bans.
import type { Db } from '@launchwrighthq/db';
import { type Clock, type Container, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import { isSqlState, SQLSTATE } from '@launchwrighthq/db';
import type { ProxyConfig } from '../config.mts';
import { type FaultScope, missingCapability, type ProbeResult, ProxyFault } from '../drivers/proxy/contract.mts';
import { Allocator, type AssignRequest, type Assignment, assignmentOf } from './allocator.mts';
import { AssignmentStore } from './assignment-store.mts';
import { type BreakerState, type BreakerStore, CircuitBreaker, outcomeOf } from './breaker.mts';
import { type ClaimFilter, defaultClaimFilter } from './claim.mts';
import { endpointOf, type SecretBox } from './exit-rows.mts';
import { ExitStore } from './exit-store.mts';
import { ProxyProfiles } from './profiles.mts';
import { scrub } from './redact.mts';
import { type TaskRoute, taskRoute } from './routes.mts';
import { ExitSync, type SyncResult } from './sync.mts';

const COUNTRY = /^[A-Za-z]{2}$/;
const REASON_MAX = 500;

export interface ProxyPoolDeps {
  db: Db;
  box: SecretBox;
  clock?: Clock;
  log?: Logger | undefined;
  breakerStore?: BreakerStore;
  container?: Container;
  /** Which listed exits a holder may claim. Default `defaultClaimFilter`. */
  claimFilter?: ClaimFilter;
}

/** The counts of one profile for `lw proxy status`. No address and no secret. */
export interface ProfileStatus {
  profile: string;
  driver: string;
  breaker: BreakerState;
  /** Valid exits per country; `-` for an exit without a country. */
  exits: Record<string, number>;
  /** Live assignments per task. */
  live: Record<string, number>;
  bans: number;
}

function lostRace(err: unknown): boolean {
  return isSqlState(err, SQLSTATE.uniqueViolation) || (err instanceof LaunchwrightError && err.code === 'proxy.assign.full');
}

/**
 * The exit pool. `assign()` gives a holder one exit per task, `report()` and `ban()`
 * keep a refused exit out of its task, `sync()` writes the lists of the inventory profiles
 * (2.7). The circuit breaker is per profile, key `proxy:breaker:<profile>`.
 */
export class ProxyPool {
  readonly profiles: ProxyProfiles;
  readonly breaker: CircuitBreaker;
  private readonly assignments: AssignmentStore;
  private readonly exits: ExitStore;
  private readonly allocator: Allocator;
  private readonly syncer: ExitSync;
  private readonly clock: Clock;
  private readonly log: Logger | undefined;

  constructor(
    readonly config: ProxyConfig,
    private readonly deps: ProxyPoolDeps,
  ) {
    this.clock = deps.clock ?? systemClock;
    this.log = deps.log;
    this.profiles = new ProxyProfiles(config.profiles, deps.container, () => this.clock.date());
    this.breaker = new CircuitBreaker(config.cooldownMs, () => this.clock.now(), deps.breakerStore);
    this.assignments = new AssignmentStore(deps.db);
    this.exits = new ExitStore(deps.db);
    const shared = { profiles: this.profiles, breaker: this.breaker, box: deps.box, clock: this.clock, log: this.log };
    this.allocator = new Allocator({ ...shared, store: this.assignments, exits: this.exits, claimFilter: deps.claimFilter ?? defaultClaimFilter });
    this.syncer = new ExitSync({ ...shared, exits: this.exits });
  }

  /** The route of a task. Throws `proxy.task.unrouted`. */
  route(task: string): TaskRoute {
    return taskRoute(this.config, task);
  }

  /**
   * The live exit of `holder` in `task`, or a new one. Null for a `direct` task, and for
   * a task with `required: false` that finds no exit. Throws `proxy.task.unrouted`,
   * `proxy.unavailable` (a ProxyFault with `context.attempts`) and `proxy.assign.race`.
   */
  async assign(holder: string, task: string, opts: AssignRequest = {}): Promise<Assignment | null> {
    const route = this.route(task);
    if (route.chain.length === 0) return null;
    if (typeof holder !== 'string' || holder.length === 0 || holder.length > 200) {
      throw new LaunchwrightError('proxy.holder.invalid', 'An assignment needs a holder of 1 to 200 characters', { context: { task } });
    }
    if (opts.country !== undefined && !COUNTRY.test(opts.country)) {
      throw new LaunchwrightError('proxy.country.invalid', `Country "${opts.country}" is not an ISO 3166-1 alpha-2 code`, { context: { task } });
    }
    const req = { ...opts, ...(opts.country !== undefined ? { country: opts.country.toUpperCase() } : {}) };
    try {
      return await this.allocator.assign(route, holder, req);
    } catch (err) {
      if (!lostRace(err)) throw err;
    }
    try {
      return await this.allocator.assign(route, holder, req);
    } catch (err) {
      if (!lostRace(err)) throw err;
      throw new LaunchwrightError('proxy.assign.race', `Two assignments of task "${task}" raced twice for one holder or one exit`, { cause: err, context: { task } });
    }
  }

  /** Releases the live exit of `holder` in `task` as `released`. False when there was none. */
  async release(holder: string, task: string): Promise<boolean> {
    return this.assignments.release(task, holder, 'released', this.clock.date());
  }

  /**
   * What a caller saw on an assignment. `SESSION` bans the exit for the task (and the
   * subject) and releases the assignment. `PROVIDER` opens the breaker of the profile. `TRANSIENT`
   * does nothing.
   */
  async report(assignment: Assignment, scope: FaultScope, opts: { reason: string; subject?: string }): Promise<void> {
    const reason = scrub(opts.reason, [assignment.exit.password]).slice(0, REASON_MAX);
    if (scope === 'SESSION') {
      await this.ban(assignment.exitId, assignment.task, { reason, ...(opts.subject !== undefined ? { subject: opts.subject } : {}) });
      await this.assignments.releaseRow(assignment.id, 'banned', this.clock.date());
    } else if (scope === 'PROVIDER') {
      await this.breaker.report(assignment.profile, 'PROVIDER');
    }
    if (scope !== 'TRANSIENT') this.log?.warn('proxy.fault', { profile: assignment.profile, task: assignment.task, fault: scope, reason });
  }

  /**
   * Bans an exit for a task, and for `subject` only when given. A ban of the whole task releases
   * its live assignments on the exit as `banned`. Gives the released count.
   */
  async ban(exitId: string, task: string, opts: { reason: string; subject?: string }): Promise<number> {
    return this.assignments.ban(exitId, task, opts.subject ?? '', opts.reason.slice(0, REASON_MAX), this.clock.date());
  }

  /**
   * Checks that an assignment may be used now: it passes for a closed profile, throws
   * `proxy.provider.open` for an open one, and probes the exit of a half-open one.
   */
  async check(assignment: Assignment): Promise<void> {
    const passage = await this.breaker.acquire(assignment.profile);
    if (passage === 'blocked') throw await this.openError(assignment.profile);
    if (passage === 'probe') await this.mustPass(assignment);
  }

  /** Probes the exit of an assignment, tells the breaker, and writes the exit address it saw. */
  async probe(assignment: Assignment): Promise<ProbeResult> {
    const result = await this.profiles.get(assignment.profile).probe(assignment.exit);
    await this.breaker.report(assignment.profile, outcomeOf(result));
    if (result.ok && result.exitIp !== undefined) await this.exits.observe(assignment.exitId, result.exitIp, result.country, this.clock.date());
    if (!result.ok) {
      this.log?.warn('proxy.fault', {
        profile: assignment.profile,
        fault: result.fault ?? 'TRANSIENT',
        reason: scrub(result.reason ?? 'probe failed', [assignment.exit.password]),
        proxy: assignment.exit.redactedUrl(),
      });
    }
    return result;
  }

  /** A new exit address for the endpoint of a mobile assignment. Needs the capability `rotate`. */
  async rotate(assignment: Assignment): Promise<Assignment> {
    const driver = this.profiles.get(assignment.profile);
    if (!driver.supports('rotate') || !driver.rotate) throw missingCapability(driver.name, 'rotate');
    const passage = await this.breaker.acquire(assignment.profile);
    if (passage === 'blocked') throw await this.openError(assignment.profile);
    const lease = { id: String(assignment.id), profile: assignment.profile, identity: assignment.holder, sticky: true, proxy: assignment.exit, createdAt: assignment.assignedAt };
    let next;
    try {
      next = await driver.rotate(lease);
    } catch (err) {
      await this.breaker.report(assignment.profile, err instanceof ProxyFault ? err.scope : 'TRANSIENT');
      throw err;
    }
    await this.exits.rotated(assignment.exitId, { exitIp: next.proxy.exitIp ?? null, host: next.proxy.host, port: next.proxy.port }, this.clock.date());
    const rotated = { ...assignment, exit: next.proxy };
    if (passage === 'probe') await this.mustPass(rotated);
    return rotated;
  }

  /** Syncs one inventory profile, or every one. */
  async sync(profile?: string): Promise<SyncResult[]> {
    return this.syncer.run(profile);
  }

  /** The profiles whose driver lists exits, so `proxy.sync` runs for them. */
  inventoryProfiles(): string[] {
    return this.syncer.inventoryProfiles();
  }

  /** The live assignments per exit inside one task, with profile and country. */
  async load(task: string): Promise<Array<{ exitId: string; profile: string; country: string | null; live: number }>> {
    return this.assignments.load(task);
  }

  /** The live assignment of a holder in a task, without making one. */
  async live(holder: string, task: string): Promise<Assignment | undefined> {
    const row = await this.assignments.live(task, holder);
    return row === undefined ? undefined : assignmentOf(row.assignment, row.exit, this.deps.box);
  }

  /** The counts of every profile: valid exits per country, live assignments per task, bans. */
  async status(): Promise<ProfileStatus[]> {
    const counts = await this.exits.status();
    const out: ProfileStatus[] = [];
    for (const profile of this.profiles.names()) {
      const exits: Record<string, number> = {};
      for (const r of counts.exits.filter((x) => x.profile === profile)) exits[r.country ?? '-'] = Number(r.valid);
      const live: Record<string, number> = {};
      for (const r of counts.live.filter((x) => x.profile === profile)) live[r.task] = Number(r.live);
      const bans = Number(counts.bans.find((x) => x.profile === profile)?.bans ?? 0);
      out.push({ profile, driver: this.profiles.driverOf(profile), breaker: await this.breaker.state(profile), exits, live, bans });
    }
    return out;
  }

  /**
   * Probes one exit of a profile for `lw proxy probe`: the valid exit with the lowest id of an
   * inventory profile, or a new session of a gateway profile, which the probe then ends. A passing
   * probe of a row writes the exit address and country. Throws `proxy.probe.none` without an exit.
   */
  async probeProfile(profile: string): Promise<ProbeResult> {
    const driver = this.profiles.get(profile);
    if (!driver.supports('inventory')) {
      const lease = await driver.lease(`probe:${profile}`, { sticky: true });
      try {
        const result = await driver.probe(lease.proxy);
        await this.breaker.report(profile, outcomeOf(result));
        return result;
      } finally {
        await driver.release(lease);
      }
    }
    const row = (await this.exits.of(profile)).find((r) => r.valid);
    if (row === undefined) throw new LaunchwrightError('proxy.probe.none', `Proxy profile "${profile}" has no valid exit; run lw proxy sync`, { context: { profile } });
    const exit = endpointOf(row, this.deps.box);
    return this.probe({ id: 0, holder: `probe:${profile}`, task: '', profile, exitId: row.id, exit, assignedAt: row.createdAt });
  }

  private async mustPass(assignment: Assignment): Promise<void> {
    const result = await this.probe(assignment);
    if (!result.ok) {
      throw new ProxyFault('proxy.probe.failed', `The probe of ${assignment.exit.redactedUrl()} failed: ${result.reason ?? 'unknown'}`, result.fault ?? 'TRANSIENT', {
        context: { profile: assignment.profile, exit: assignment.exitId },
      });
    }
  }

  private async openError(profile: string): Promise<ProxyFault> {
    const until = await this.breaker.openUntil(profile);
    const when = until !== undefined ? new Date(until).toISOString() : 'a probe passes';
    return new ProxyFault('proxy.provider.open', `Proxy profile "${profile}" is open after a PROVIDER fault until ${when}`, 'PROVIDER', {
      context: { profile, until },
    });
  }
}
