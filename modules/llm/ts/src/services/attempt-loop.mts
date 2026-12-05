// The attempt loop of the llm service: the chain walk, retry and failover, the budget, the cap and a ledger row per attempt.
import { type Clock, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { LlmConfig } from '../config.mts';
import type { AttemptLedger } from './attempt-ledger.mts';
import type { Attempt, Drivers, Outcome, RowBase } from './attempt-types.mts';
import type { ConcurrencyCap, Slot } from './concurrency.mts';
import { asLlmError, LlmError, type LlmErrorKind } from './errors.mts';
import { AttemptTimer, CallBudget, callLimits, failureLines, type LinkFailure, type TaskLimits } from './limits.mts';
import type { CallOptions, RouteInfo } from './manager.mts';
import type { FailoverAction, LlmPolicies } from './policies.mts';
import type { ProfileDrivers } from './profile-drivers.mts';
import type { Profile } from './profiles.mts';
import { resolveChain, type RouteLink, type RouteSource, type Routing } from './routing.mts';

/** The error that an `accept` check threw. The attempt loop records the attempt and throws `raised` unchanged. */
export class AcceptRaised extends Error {
  constructor(readonly raised: unknown) {
    super(`The answer check threw: ${messageOf(raised)}`);
  }
}

export interface AttemptLoopDeps {
  cap?: ConcurrencyCap | undefined;
  sleep?: ((ms: number) => Promise<void>) | undefined;
  clock?: Clock | undefined;
  random?: (() => number) | undefined;
  now: () => number;
  /** The failover and chain walk decisions, defaults included. */
  policies: LlmPolicies;
}

type Next = Exclude<FailoverAction, { action: 'stop' }>;

export class AttemptLoop {
  constructor(
    private readonly config: LlmConfig,
    private readonly routing: Routing,
    private readonly drivers: ProfileDrivers,
    private readonly ledger: AttemptLedger,
    private readonly deps: AttemptLoopDeps,
  ) {}

  /** The links of a call. A bad request chain is a caller error. */
  private chainOf(task: string, opts: CallOptions): { links: RouteLink[]; source: RouteSource } {
    try {
      const r = resolveChain(this.routing, task, { ...(opts.tenant ? { tenant: opts.tenant } : {}), ...(opts.locale ? { locale: opts.locale } : {}) }, opts.chain);
      if (opts.chain !== undefined) {
        const unknown = r.links.filter((l) => !this.drivers.profiles.has(l.profile)).map((l) => l.profile);
        if (unknown.length > 0) throw new LlmError({ kind: 'invalid_request' }, `The request chain names profiles that are not configured: ${unknown.join(', ')}.`);
      }
      return r;
    } catch (err) {
      if (err instanceof LlmError) throw err;
      if (opts.chain !== undefined) throw new LlmError({ kind: 'invalid_request' }, messageOf(err), { cause: err });
      throw err;
    }
  }

  private backoffMs(attempt: number, retryAfterMs: number | undefined): number {
    if (retryAfterMs !== undefined) return retryAfterMs;
    const r = this.config.retry;
    const base = Math.min(r.maxMs, r.baseMs * 2 ** (attempt - 1));
    return Math.round(base * (0.5 + (this.deps.random?.() ?? Math.random()) * 0.5));
  }

  private sleep(ms: number): Promise<void> {
    return this.deps.sleep ? this.deps.sleep(ms) : systemClock.sleep(ms);
  }

  /** The limits of a call (the task limits, with the call limits over them) and a budget that starts now. */
  private limitsOf(task: string, opts: CallOptions): { limits: TaskLimits; budget: CallBudget } {
    const limits = callLimits(this.routing.limits?.[task] ?? {}, opts.limits);
    return { limits, budget: new CallBudget(task, limits.budgetMs, () => this.deps.now()) };
  }

  /** The timer of one attempt, from the task timeout and the budget left. */
  private timer(limits: TaskLimits, budget: CallBudget, signal: AbortSignal | undefined, facts: { profile: string; driver: string; model: string }): AttemptTimer {
    return new AttemptTimer(budget.attemptMs(limits.timeoutMs), this.deps.clock ?? systemClock, signal, facts);
  }

  /**
   * What follows a failed attempt: `retry` after a wait, or the `next` link. Throws the error of a
   * stop, and `llm.budget.spent` when the budget is spent or ends during the wait.
   */
  private afterFailure(err: LlmError, attempt: number, limits: TaskLimits, budget: CallBudget, failures: LinkFailure[], at: { profile: string; model: string }): Next {
    const next = this.deps.policies.failover({ err, attempt, limits, retry: this.config.retry, backoffMs: (n, wait) => this.backoffMs(n, wait) });
    if (next.action === 'stop') throw err;
    if (budget.spent() || (next.action === 'retry' && budget.outlasts(next.waitMs))) throw budget.error([...failures, { ...at, err }]);
    return next;
  }

  private chainFailed(task: string, failures: LinkFailure[]): LlmError {
    const last = failures.at(-1);
    const kind: LlmErrorKind = last?.err.kind ?? 'config';
    return new LlmError({ kind, ...(last?.err.status ? { status: last.err.status } : {}) }, `Every link of task "${task}" failed:\n${failureLines(failures)}`, {
      code: 'llm.chain.failed',
      cause: last?.err,
    });
  }

  private leaseMs(p: Profile): number {
    const r = this.config.retry;
    return p.timeoutMs * (r.attempts + 1) + r.maxMs * r.attempts + 5_000;
  }

  /**
   * A slot of the profile, with a wait that ends at the budget. Null after a `capacity` failure of
   * the link. Throws `llm.budget.spent` when the budget ends during the wait.
   */
  private async slotOf(base: RowBase, at: { profile: Profile; model: string; position: number }, budget: CallBudget, failures: LinkFailure[]): Promise<Slot | null> {
    const { profile: p, model, position } = at;
    if (!p.maxInflight || !this.deps.cap) return { release: async () => undefined };
    const waitStarted = this.deps.now();
    const slot = await this.deps.cap.acquire(p.name, p.maxInflight, this.leaseMs(p), base.opts.signal, budget.remainingMs());
    if (slot) return slot;
    // A task in `hold` throws `llm.capacity.held` and tries no next link.
    const held = this.config.hold.includes(base.task);
    const facts = { kind: 'capacity' as const, profile: p.name, driver: p.driver, model };
    const err = held
      ? new LlmError(facts, `Profile "${p.name}" stayed at its cap of ${p.maxInflight} calls, and task "${base.task}" is in llm.hold.`, { code: 'llm.capacity.held' })
      : new LlmError(facts, `Profile "${p.name}" stayed at its cap of ${p.maxInflight} calls.`);
    await this.ledger.record(base, { profile: p, model, position, attempt: 1 }, waitStarted, undefined, err);
    if (held) throw err;
    failures.push({ profile: p.name, model, err });
    if (budget.spent()) throw budget.error(failures);
    return null;
  }

  /** Runs a call with no stream through the attempt loop. */
  async walk<D, T>(
    base: RowBase,
    pick: (d: Drivers) => D | undefined,
    run: (driver: D, a: Attempt) => Promise<Outcome<T>>,
    check?: (value: T, a: Attempt, limits: TaskLimits) => T,
  ): Promise<{ value: T; route: RouteInfo }> {
    const steps = this.attempts<D, T, never>(
      base,
      pick,
      async function* (driver, a) {
        return await run(driver, a);
      },
      check,
    );
    const step = await steps.next();
    if (!step.done) throw new LlmError({ kind: 'config' }, `The attempt loop of task "${base.task}" gave an event to a call with no stream.`);
    return step.value;
  }

  /**
   * The one attempt loop of every call. Walks the chain of a task within its limits, retries a link
   * or goes to the next one, and writes a ledger row per attempt. Yields the stream events of an
   * attempt and returns the value and the route. A step that returns no outcome is a stream with no
   * finish event. A failure after a text or tool-call event ends the call with that error. `check`
   * runs on each outcome with the limits of the call; its failure keeps the usage of the outcome in
   * the ledger row.
   */
  async *attempts<D, T, E extends { type: string }>(
    base: RowBase,
    pick: (d: Drivers) => D | undefined,
    run: (driver: D, a: Attempt) => AsyncGenerator<E, Outcome<T> | undefined>,
    check?: (value: T, a: Attempt, limits: TaskLimits) => T,
  ): AsyncGenerator<E, { value: T; route: RouteInfo }> {
    const { limits, budget } = this.limitsOf(base.task, base.opts);
    const { links: chain, source } = this.chainOf(base.task, base.opts);
    const links = this.deps.policies.chainWalk({ task: base.task, source, links: chain, tenant: base.opts.tenant, locale: base.opts.locale });
    const failures: LinkFailure[] = [];
    for (const [position, link] of links.entries()) {
      const prep = this.drivers.prepare(link, pick);
      if ('err' in prep) {
        if (prep.profile) await this.ledger.record(base, { profile: prep.profile, model: prep.model || '-', position, attempt: 1 }, this.deps.now(), undefined, prep.err);
        failures.push({ profile: link.profile, model: prep.model, err: prep.err });
        continue;
      }
      const { profile, model, driver } = prep;
      const slot = await this.slotOf(base, { profile, model, position }, budget, failures);
      if (!slot) continue;
      try {
        for (let attempt = 1; ; attempt++) {
          if (budget.spent()) throw budget.error(failures);
          const started = this.deps.now();
          const facts = { profile: profile.name, driver: profile.driver, model };
          const timer = this.timer(limits, budget, base.opts.signal, facts);
          let emitted = false;
          let out: Outcome<T> | undefined;
          let err: LlmError;
          try {
            const apiKey = await timer.race(this.drivers.apiKeyOf(profile));
            const a: Attempt = { profile, link, model, apiKey, position, attempt, signal: timer.signal };
            const steps = run(driver, a);
            let step: IteratorResult<E, Outcome<T> | undefined> | undefined;
            try {
              for (step = await timer.race(steps.next()); !step.done; step = await timer.race(steps.next())) {
                if (step.value.type !== 'thinking') emitted = true;
                yield step.value;
              }
            } finally {
              // After a timeout the driver has the abort; its pending step can hold `return` forever.
              if (!timer.expired && step?.done !== true) await steps.return(undefined);
            }
            out = step.value;
            if (!out) throw new LlmError({ kind: 'malformed', ...facts }, 'The stream ended without a finish event.');
            const value = check ? check(out.value, a, limits) : out.value;
            await this.ledger.record(base, { profile, model, position, attempt }, started, out, undefined);
            return { value, route: { task: base.task, source, profile: profile.name, driver: profile.driver, model: out.model, position, attempt } };
          } catch (e) {
            if (e instanceof AcceptRaised) {
              await this.ledger.record(base, { profile, model, position, attempt }, started, out, new LlmError({ ...facts, kind: 'other' }, e.message));
              throw e.raised;
            }
            err = asLlmError(timer.errorOf(e), facts, base.opts.signal);
          } finally {
            timer.dispose();
          }
          await this.ledger.record(base, { profile, model, position, attempt }, started, out, err);
          if (emitted) throw err;
          const next = this.afterFailure(err, attempt, limits, budget, failures, { profile: profile.name, model });
          if (next.action === 'next') {
            failures.push({ profile: profile.name, model, err });
            break;
          }
          await this.sleep(next.waitMs);
        }
      } finally {
        await slot.release();
      }
    }
    throw this.chainFailed(base.task, failures);
  }
}
