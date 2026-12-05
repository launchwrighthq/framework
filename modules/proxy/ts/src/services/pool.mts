// `ProxyPool`: one service for profiles, tasks, exits, assignments and bans.
import type { Db, WriteOptions } from '@launchwrighthq/db';
import { type Clock, type Container, type EventBus, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import { isSqlState, SQLSTATE } from '@launchwrighthq/db';
import type { ProxyConfig } from '../config.mts';
import { type FaultScope, missingCapability, type ProbeResult, ProxyFault } from '../drivers/proxy/contract.mts';
import { assignmentReleased, exitBanned, faultReported } from '../events.mts';
import { Allocator, type AssignRequest, type Assignment, assignmentOf, changedPayload } from './allocator.mts';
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

export interface ProxyPoolDeps {
  db: Db;
  box: SecretBox;
  clock?: Clock;
  log?: Logger | undefined;
  breakerStore?: BreakerStore;
  container?: Container;
  /** Which listed exits a holder may claim. Default `defaultClaimFilter`. */
  claimFilter?: ClaimFilter;
  /** The bus that gets the events of `events.mts` after each change commits. */
  events?: Pick<EventBus, 'emit'>;
}

/** The fields of a ban, and the caller's transaction. */
export interface BanRequest extends WriteOptions {
  reason: string;
  subject?: string;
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
    this.allocator = this.allocatorOn(this.assignments, this.exits);
    this.syncer = new ExitSync({ profiles: this.profiles, breaker: this.breaker, box: deps.box, clock: this.clock, log: this.log, exits: this.exits });
  }

  private allocatorOn(store: AssignmentStore, exits: ExitStore, tx?: Db): Allocator {
    const { box, claimFilter, events } = this.deps;
    return new Allocator({ profiles: this.profiles, breaker: this.breaker, box, clock: this.clock, log: this.log, store, exits, claimFilter: claimFilter ?? defaultClaimFilter, events, tx });
  }

  /** The assignment store and the allocator whose queries run in `tx`, or the pool's own without it. */
  private on(tx: Db | undefined): { assignments: AssignmentStore; allocator: Allocator } {
    if (tx === undefined) return { assignments: this.assignments, allocator: this.allocator };
    const assignments = new AssignmentStore(tx);
    return { assignments, allocator: this.allocatorOn(assignments, new ExitStore(tx), tx) };
  }

  /** The route of a task. Throws `proxy.task.unrouted`. */
  route(task: string): TaskRoute {
    return taskRoute(this.config, task);
  }

  /**
   * The live exit of `holder` in `task`, or a new one. Null for a `direct` task, and for
   * a task with `required: false` that finds no exit. Throws `proxy.task.unrouted`,
   * `proxy.unavailable` (a ProxyFault with `context.attempts`) and `proxy.assign.race`. With
   * `tx`, every query runs in that transaction, and a lost race rolls back only its savepoint.
   */
  async assign(holder: string, task: string, opts: AssignRequest & WriteOptions = {}): Promise<Assignment | null> {
    const route = this.route(task);
    if (route.chain.length === 0) return null;
    if (typeof holder !== 'string' || holder.length === 0 || holder.length > 200) {
      throw new LaunchwrightError('proxy.holder.invalid', 'An assignment needs a holder of 1 to 200 characters', { context: { task } });
    }
    if (opts.country !== undefined && !COUNTRY.test(opts.country)) {
      throw new LaunchwrightError('proxy.country.invalid', `Country "${opts.country}" is not an ISO 3166-1 alpha-2 code`, { context: { task } });
    }
    const { tx, ...wanted } = opts;
    const req = { ...wanted, ...(wanted.country !== undefined ? { country: wanted.country.toUpperCase() } : {}) };
    const { allocator } = this.on(tx);
    try {
      return await allocator.assign(route, holder, req);
    } catch (err) {
      if (!lostRace(err)) throw err;
    }
    try {
      return await allocator.assign(route, holder, req);
    } catch (err) {
      if (!lostRace(err)) throw err;
      throw new LaunchwrightError('proxy.assign.race', `Two assignments of task "${task}" raced twice for one holder or one exit`, { cause: err, context: { task } });
    }
  }

  /** Releases the live exit of `holder` in `task` as `released`. False when there was none. */
  async release(holder: string, task: string, opts: WriteOptions = {}): Promise<boolean> {
    const row = await this.on(opts.tx).assignments.release(task, holder, 'released', this.clock.date());
    if (row === undefined) return false;
    await this.deps.events?.emit(assignmentReleased, changedPayload(row, 'released'), { tx: opts.tx });
    return true;
  }

  /**
   * What a caller saw on an assignment. `SESSION` bans the exit for the task (and the
   * subject) and releases the assignment. `PROVIDER` opens the breaker of the profile. `TRANSIENT`
   * does nothing.
   */
  async report(assignment: Assignment, scope: FaultScope, opts: BanRequest): Promise<void> {
    if (scope === 'TRANSIENT') return;
    const reason = scrub(opts.reason, [assignment.exit.password]).slice(0, this.config.reasonMax);
    const { id, holder, task, exitId, profile } = assignment;
    if (scope === 'SESSION') {
      await this.ban(exitId, task, { ...opts, reason });
      if (await this.on(opts.tx).assignments.releaseRow(id, 'banned', this.clock.date())) {
        await this.deps.events?.emit(assignmentReleased, changedPayload({ id, holder, task, exitId }, 'banned'), { tx: opts.tx });
      }
    } else {
      await this.breaker.report(profile, 'PROVIDER');
    }
    this.log?.warn('proxy.fault', { profile, task, fault: scope, reason });
    await this.deps.events?.emit(faultReported, { assignmentId: id, task, profile, exitId, scope }, { tx: opts.tx });
  }

  /**
   * Bans an exit for a task, and for `subject` only when given. A ban of the whole task releases
   * its live assignments on the exit as `banned`. Gives the released count.
   */
  async ban(exitId: string, task: string, opts: BanRequest): Promise<number> {
    const subject = opts.subject ?? '';
    const { banned, released } = await this.on(opts.tx).assignments.ban(exitId, task, subject, opts.reason.slice(0, this.config.reasonMax), this.clock.date());
    if (banned) await this.deps.events?.emit(exitBanned, { exitId, task, subject: subject === '' ? null : subject, released: released.length }, { tx: opts.tx });
    for (const row of released) await this.deps.events?.emit(assignmentReleased, changedPayload(row, 'banned'), { tx: opts.tx });
    return released.length;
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
