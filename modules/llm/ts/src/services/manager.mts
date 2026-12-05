// The llm service: profiles, task routing, retry and failover, the ledger, prices, prompts and the concurrency cap.
import { BootError, type Clock, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { LlmConfig } from '../config.mts';
import { type AnswerSchema, type ChatCall, type ChatDriver, type ChatEvent, type ChatMessage, type ChatResult, type ContentPart, toolText } from '../drivers/chat/contract.mts';
import type { ConcurrencyCap, Slot } from './concurrency.mts';
import { asLlmError, errorSummary, failsOver, LlmError, type LlmErrorKind, retriesSame } from './errors.mts';
import type { LedgerRow, LedgerSink } from './ledger.mts';
import { AttemptTimer, CallBudget, callLimits, failureLines, type LinkFailure, type TaskLimits } from './limits.mts';
import { KNOWN_RATES_DATE, knownRates } from './known-rates.mts';
import { costOf, type Metered, type Price, type PriceSource, staticPrices } from './prices.mts';
import { BUILTIN_DRIVERS, buildProfile, type DriverFactories, type Profile } from './profiles.mts';
import type { PromptLibrary, RenderedPrompt } from './prompts.mts';
import { checkRouting, parseChain, resolveChain, type RouteLink, type RouteSource, type Routing } from './routing.mts';
import type { ProfileOptions, ProviderOptions, Usage } from './types.mts';

/** The part of the prompt override layer that the service reads. `PromptOverrides` of `/store` has it. */
export interface PromptOverlay {
  library(base: PromptLibrary): Promise<PromptLibrary>;
}

/** What the service needs from outside. Each part is optional; the provider fills what is bound. */
export interface LlmDeps {
  /**
   * Reads an API key by its reference, such as the secrets store. The service reads no environment:
   * pass `envKeys(env)` to read keys from an env object. Without it, a profile with `keyRef` fails
   * its call with `llm.keys.missing`.
   */
  keys?: (ref: string) => Promise<string | undefined>;
  ledger?: LedgerSink;
  /** The price table. A model without a row there takes `llm.prices.rates`, then `knownRates`. */
  prices?: PriceSource;
  cap?: ConcurrencyCap;
  prompts?: PromptLibrary;
  overrides?: PromptOverlay;
  log?: Logger;
  /** The fetch of every fetch-based driver and the Anthropic SDK. Tests pass a fixture replay. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** The clock of the attempt timeout of a task (`limits.<task>.timeoutMs`). Tests pass a fake clock. */
  clock?: Clock;
  random?: () => number;
  /** The env file that boot errors name. */
  envFile?: string;
}

/** Who and what a call is for. Every field is optional. */
export interface CallOptions {
  /** A chain in the contract syntax that replaces the routing of this one call. */
  chain?: string;
  tenant?: string;
  locale?: string;
  /** Who started the call, for the ledger: for example `user:42` or `job:render`. */
  actor?: string;
  jobId?: string;
  signal?: AbortSignal;
  /** Limits of this one call. Each field that is set replaces the field of `limits.<task>`. */
  limits?: TaskLimits;
}

/** A chat request to the service. The service fills the model, the key and the profile limits. */
export interface ChatRequest {
  system?: string;
  systemCache?: ChatCall['systemCache'];
  messages?: ChatMessage[];
  /**
   * A rendered prompt file. Its `system` message becomes the system prompt (unless `system` is
   * set), its `user` messages come before `messages`, its schema is the answer schema (unless
   * `schema` is set), and the ledger records its name and hash.
   */
  prompt?: RenderedPrompt;
  tools?: ChatCall['tools'];
  toolChoice?: ChatCall['toolChoice'];
  maxTokens?: number;
  temperature?: number;
  schema?: AnswerSchema;
  thinking?: ChatCall['thinking'];
  effort?: ChatCall['effort'];
  providerOptions?: ProviderOptions;
  /** Options keyed by profile name. Each link gets only those of its own profile, after `providerOptions`. */
  profileOptions?: ProfileOptions;
  /**
   * A check of each answer after the built-in checks. `json` is the parsed answer of a schema
   * request. A string rejects the answer: the attempt fails with kind `rejected` and the next link
   * runs. An error that it throws ends the call unchanged. `stream` refuses a request with it.
   */
  accept?: (result: ChatResult, json: unknown) => string | undefined;
}

/** Which link answered. */
export interface RouteInfo {
  task: string;
  source: RouteSource;
  profile: string;
  driver: string;
  model: string;
  /** 0 is the first link of the chain. */
  position: number;
  /** 1 is the first attempt on that link. */
  attempt: number;
}

export interface LlmChatResult extends ChatResult {
  /** The parsed answer when the request has a schema. */
  json?: unknown;
  route: RouteInfo;
}

/** A driver event of a stream before its `finish`. */
type StreamEvent = Exclude<ChatEvent, { type: 'finish' }>;

/** A stream event of the service: the driver events, and `finish` with an LlmChatResult. */
export type LlmEvent = StreamEvent | { type: 'finish'; result: LlmChatResult };

interface Attempt {
  profile: Profile;
  link: RouteLink;
  model: string;
  apiKey: string | undefined;
  position: number;
  attempt: number;
  /** Aborts when the caller aborts or the attempt timeout of the task fires. */
  signal: AbortSignal | undefined;
}

interface Outcome<T> {
  value: T;
  usage: Usage;
  model: string;
  responseChars: number;
}

interface RowBase {
  task: string;
  requestChars: number;
  prompt?: RenderedPrompt | undefined;
  opts: CallOptions;
}

type Drivers = { chat?: ChatDriver };

/** A chat answer and its driver call. After the checks, `json` holds the parsed answer of a schema request. */
interface ChatAnswer {
  result: ChatResult;
  call: ChatCall;
  json?: unknown;
}

/** The error that an `accept` check threw. The attempt loop records the attempt and throws `raised` unchanged. */
class AcceptRaised extends Error {
  constructor(readonly raised: unknown) {
    super(`The answer check threw: ${messageOf(raised)}`);
  }
}

const textOf = (content: string | ContentPart[]): string => (typeof content === 'string' ? content : content.map((p) => (p.type === 'text' ? p.text : '')).join(''));

/** The chars of a chat request: the system prompt and every message text. */
export function requestChars(call: Pick<ChatCall, 'system' | 'messages'>): number {
  let n = call.system?.length ?? 0;
  for (const m of call.messages) n += m.role === 'tool' ? toolText(m.result).length : textOf(m.content).length;
  return n;
}

/**
 * The system prompt, messages and schema of a request. A rendered prompt gives its system message,
 * its user messages before `messages`, and its schema, unless the request sets its own.
 */
export function assemble(req: ChatRequest): { system?: string; messages: ChatMessage[]; schema?: AnswerSchema } {
  const fromPrompt = req.prompt?.messages ?? [];
  const promptSystem = fromPrompt
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const system = req.system ?? (promptSystem || undefined);
  const messages: ChatMessage[] = [...fromPrompt.filter((m) => m.role === 'user').map((m): ChatMessage => ({ role: 'user', content: m.content })), ...(req.messages ?? [])];
  const schema = req.schema ?? (req.prompt?.schema ? { name: (req.prompt.name.split('/').at(-1) ?? 'answer').replace(/-/g, '_'), schema: req.prompt.schema } : undefined);
  return { ...(system ? { system } : {}), messages, ...(schema ? { schema } : {}) };
}

/** Parses a JSON answer. A code fence around it is removed. Throws `malformed`. */
export function parseJsonAnswer(text: string, facts: { driver: string; profile: string; model: string }): unknown {
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/.exec(text.trim());
  const body = fenced ? (fenced[1] as string) : text;
  try {
    return JSON.parse(body);
  } catch (cause) {
    throw new LlmError({ kind: 'malformed', ...facts }, `The answer is not JSON: ${text.slice(0, 200)}`, { cause });
  }
}

/**
 * The llm service. Each call names a task; the routing gives the chain of links. The service walks
 * the chain: it retries a link on a 429, a 5xx, a timeout or a network error (with backoff and the
 * provider's `retry-after`), goes to the next link on any other failure, and stops at once on a
 * malformed request (HTTP 400 or 422), which it reports as a caller error (`llm.request.invalid`),
 * unless `onInvalid` of the limits is `next`. A blank answer, a refusal, an answer that does not
 * parse as the schema asks and an answer that `accept` rejects are failures. Each attempt writes
 * one ledger row, failures included; a failed answer keeps its tokens and cost.
 */
export class LlmManager {
  readonly profiles: Map<string, Profile>;
  private readonly factories = new Map<string, DriverFactories>(Object.entries(BUILTIN_DRIVERS));
  private readonly built = new Map<string, Drivers>();
  private readonly routing: Routing;
  private readonly keys: ((ref: string) => Promise<string | undefined>) | undefined;
  private readonly configured: PriceSource;
  private readonly known = staticPrices(knownRates, `known ${KNOWN_RATES_DATE}`);

  constructor(
    readonly config: LlmConfig,
    private readonly deps: LlmDeps = {},
  ) {
    this.keys = deps.keys;
    this.configured = staticPrices(config.prices.rates);
    this.profiles = new Map(Object.entries(config.profiles).map(([name, cfg]) => [name, buildProfile(name, cfg, deps.fetch)]));
    this.routing = { tasks: config.tasks, overrides: config.overrides, limits: config.limits, ...(config.fallback ? { fallback: config.fallback } : {}) };
  }

  /** Adds or replaces a driver. Profiles that name it build it at their next call. */
  extend(driver: string, factories: DriverFactories): this {
    this.factories.set(driver, factories);
    for (const [name, p] of this.profiles) if (p.driver === driver) this.built.delete(name);
    return this;
  }

  private now(): number {
    return this.deps.now?.() ?? systemClock.now();
  }

  private bootError(key: string, reason: string, cause?: unknown): BootError {
    const envFile = this.deps.envFile ?? '.env';
    return new BootError('llm.config', `Boot failed in module "llm": key "${key}" ${reason}. Check ${envFile}.`, {
      ...(cause === undefined ? {} : { cause }),
      context: { module: 'llm', key, envFile },
    });
  }

  /**
   * Checks the config at boot: every profile names a known driver and builds, a cap has the cache,
   * every chain parses, names configured profiles and known
   * flags, every link has a model, every file of the prompt folder follows the format, and every
   * name in `hold` is a routed task. Throws BootError that names the key.
   */
  checkDrivers(): void {
    for (const [name, p] of this.profiles) {
      const f = this.factories.get(p.driver);
      if (!f) throw this.bootError(`llm.profiles.${name}.driver`, `names driver "${p.driver}", which is not known (known: ${[...this.factories.keys()].join(', ')})`);
      try {
        this.driversOf(p);
      } catch (err) {
        const key = err instanceof LlmError && typeof err.context['key'] === 'string' ? err.context['key'] : 'driver';
        throw this.bootError(`llm.profiles.${name}.${key}`, `is missing or invalid (${messageOf(err)})`, err);
      }
      if (p.maxInflight && !this.deps.cap) throw this.bootError(`llm.profiles.${name}.maxInflight`, 'needs the cache module, and CACHE is not bound');
    }
    const problems = checkRouting(this.routing, [...this.profiles.keys()]);
    if (problems.length > 0) {
      const first = problems[0] as { key: string; reason: string };
      throw this.bootError(first.key, first.reason);
    }
    const chains: Array<[string, string]> = [
      ...Object.entries(this.routing.tasks).map(([t, c]): [string, string] => [`llm.tasks.${t}`, c]),
      ...(this.routing.overrides ?? []).flatMap((o, i) => Object.entries(o.tasks).map(([t, c]): [string, string] => [`llm.overrides.${i}.tasks.${t}`, c])),
      ...(this.routing.fallback ? [['llm.fallback', this.routing.fallback] as [string, string]] : []),
    ];
    for (const [key, chain] of chains) {
      for (const link of parseChain(chain)) {
        const p = this.profiles.get(link.profile) as Profile;
        if (!link.model && !p.defaultModel) {
          throw this.bootError(key, `names profile "${link.profile}" without a model, and the profile has no defaultModel`);
        }
      }
    }
    const lib = this.deps.prompts;
    if (lib) {
      const faults = lib.checkAll();
      if (faults.length > 0) throw this.bootError('llm.prompts.dir', `holds files outside the prompt format: ${faults.slice(0, 5).join('; ')}`);
    }
    const routed = new Set([
      ...Object.keys(this.routing.tasks),
      ...(this.routing.overrides ?? []).flatMap((o) => Object.keys(o.tasks)),
      ...(lib ? lib.names().map((n) => lib.load(n).task) : []),
    ]);
    const unrouted = this.config.hold.find((t) => !routed.has(t));
    if (unrouted !== undefined) throw this.bootError('llm.hold', `names task "${unrouted}", which no task, override or prompt file routes`);
  }

  private driversOf(p: Profile): Drivers {
    const hit = this.built.get(p.name);
    if (hit) return hit;
    const f = this.factories.get(p.driver);
    if (!f) throw new LlmError({ kind: 'config', profile: p.name, driver: p.driver }, `Profile "${p.name}" names driver "${p.driver}", which is not known.`);
    const d: Drivers = f.chat ? { chat: f.chat(p) } : {};
    this.built.set(p.name, d);
    return d;
  }

  /** The chat driver of a profile, for tests and for `lw llm probe`. */
  chatDriver(profile: string): ChatDriver | undefined {
    const p = this.profiles.get(profile);
    return p ? this.driversOf(p).chat : undefined;
  }

  /** The API key of a profile, read now from the key store. Undefined for a profile without keyRef. */
  async apiKeyOf(p: Profile): Promise<string | undefined> {
    if (!p.keyRef) return undefined;
    if (this.keys === undefined) {
      throw new LlmError(
        { kind: 'config', profile: p.name, driver: p.driver },
        `Profile "${p.name}" names key reference "${p.keyRef}", but the service has no key reader. Pass \`keys\` to LlmManager, for example the secrets store or envKeys(env).`,
        { code: 'llm.keys.missing' },
      );
    }
    const key = await this.keys(p.keyRef);
    if (!key) throw new LlmError({ kind: 'config', profile: p.name, driver: p.driver }, `The key store has no value for key reference "${p.keyRef}" of profile "${p.name}".`);
    return key;
  }

  /** The links of a call. A bad request chain is a caller error. */
  private chainOf(task: string, opts: CallOptions): { links: RouteLink[]; source: RouteSource } {
    try {
      const r = resolveChain(this.routing, task, { ...(opts.tenant ? { tenant: opts.tenant } : {}), ...(opts.locale ? { locale: opts.locale } : {}) }, opts.chain);
      if (opts.chain !== undefined) {
        const unknown = r.links.filter((l) => !this.profiles.has(l.profile)).map((l) => l.profile);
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

  /** `retry` with the wait, `next` link, or `stop` (throw the error to the caller). */
  private decide(err: LlmError, attempt: number, limits: TaskLimits): { action: 'retry'; waitMs: number } | { action: 'next' } | { action: 'stop' } {
    if (err.kind === 'invalid_request' && limits.onInvalid === 'next') return { action: 'next' };
    if (!failsOver(err.kind)) return { action: 'stop' };
    const retries = limits.attempts ?? this.config.retry.attempts;
    if (retriesSame(err.kind) && attempt <= retries) {
      if (err.retryAfterMs !== undefined && err.retryAfterMs > this.config.retry.maxMs) return { action: 'next' };
      return { action: 'retry', waitMs: this.backoffMs(attempt, err.retryAfterMs) };
    }
    return { action: 'next' };
  }

  private sleep(ms: number): Promise<void> {
    return this.deps.sleep ? this.deps.sleep(ms) : systemClock.sleep(ms);
  }

  /** The limits of a call (the task limits, with the call limits over them) and a budget that starts now. */
  private limitsOf(task: string, opts: CallOptions): { limits: TaskLimits; budget: CallBudget } {
    const limits = callLimits(this.routing.limits?.[task] ?? {}, opts.limits);
    return { limits, budget: new CallBudget(task, limits.budgetMs, () => this.now()) };
  }

  /** The timer of one attempt, from the task timeout and the budget left. */
  private timer(limits: TaskLimits, budget: CallBudget, signal: AbortSignal | undefined, facts: { profile: string; driver: string; model: string }): AttemptTimer {
    return new AttemptTimer(budget.attemptMs(limits.timeoutMs), this.deps.clock ?? systemClock, signal, facts);
  }

  /**
   * What follows a failed attempt: `retry` after a wait, or the `next` link. Throws the error of a
   * stop, and `llm.budget.spent` when the budget is spent or ends during the wait.
   */
  private afterFailure(err: LlmError, attempt: number, limits: TaskLimits, budget: CallBudget, failures: LinkFailure[], at: { profile: string; model: string }): { action: 'retry'; waitMs: number } | { action: 'next' } {
    const next = this.decide(err, attempt, limits);
    if (next.action === 'stop') throw err;
    if (budget.spent() || (next.action === 'retry' && budget.outlasts(next.waitMs))) throw budget.error([...failures, { ...at, err }]);
    return next;
  }

  /** The rate of a call: the price table when bound, then `llm.prices.rates`, then `knownRates`. */
  private async priceFor(driver: string, model: string, at: Date): Promise<Price | undefined> {
    return (await this.deps.prices?.priceFor(driver, model, at)) ?? (await this.configured.priceFor(driver, model, at)) ?? (await this.known.priceFor(driver, model, at));
  }

  private async record(base: RowBase, at: { profile: Profile; model: string; position: number; attempt: number }, started: number, outcome: Outcome<unknown> | undefined, err: LlmError | undefined): Promise<void> {
    if (!this.deps.ledger) return;
    const startedAt = new Date(started);
    const metered: Metered = { usage: outcome?.usage ?? {} };
    let cost: number | null = null;
    if (outcome) {
      try {
        cost = costOf(await this.priceFor(at.profile.driver, at.model, startedAt), metered);
      } catch (e) {
        this.deps.log?.error('llm price lookup failed; the ledger row has no cost', { driver: at.profile.driver, model: at.model, error: errorSummary(e) });
      }
    }
    const u = outcome?.usage ?? {};
    const row: LedgerRow = {
      startedAt,
      task: base.task,
      modality: 'chat',
      profile: at.profile.name,
      driver: at.profile.driver,
      model: outcome?.model ?? at.model,
      chainPosition: at.position,
      attempt: at.attempt,
      status: err ? 'error' : 'ok',
      inputTokens: u.inputTokens ?? null,
      outputTokens: u.outputTokens ?? null,
      cacheReadTokens: u.cacheReadTokens ?? null,
      cacheWriteTokens: u.cacheWriteTokens ?? null,
      thinkingTokens: u.thinkingTokens ?? null,
      images: 0,
      requestChars: base.requestChars,
      responseChars: outcome?.responseChars ?? 0,
      audioMs: null,
      latencyMs: Math.max(0, Math.round(this.now() - started)),
      costUsd: cost,
      promptName: base.prompt?.name ?? null,
      promptHash: base.prompt?.hash ?? null,
      tenantId: base.opts.tenant ?? null,
      actor: base.opts.actor ?? null,
      jobId: base.opts.jobId ?? null,
      httpStatus: err?.status ?? null,
      errorKind: err?.kind ?? null,
      error: err ? errorSummary(err) : null,
    };
    try {
      await this.deps.ledger.record(row);
    } catch (e) {
      // The answer stands; a lost ledger row is logged, never silent.
      this.deps.log?.error('llm ledger write failed', { task: row.task, profile: row.profile, model: row.model, status: row.status, error: errorSummary(e) });
    }
  }

  private chainFailed(task: string, failures: LinkFailure[]): LlmError {
    const last = failures.at(-1);
    const kind: LlmErrorKind = last?.err.kind ?? 'config';
    return new LlmError({ kind, ...(last?.err.status ? { status: last.err.status } : {}) }, `Every link of task "${task}" failed:\n${failureLines(failures)}`, {
      code: 'llm.chain.failed',
      cause: last?.err,
    });
  }

  /** The profile, model and driver of one link, or the reason the link cannot run. */
  private prepare<D>(link: RouteLink, pick: (d: Drivers) => D | undefined): { profile: Profile; model: string; driver: D } | { profile: Profile | undefined; model: string; err: LlmError } {
    const profile = this.profiles.get(link.profile);
    if (!profile) return { profile, model: link.model ?? '', err: new LlmError({ kind: 'config', profile: link.profile }, `Profile "${link.profile}" is not configured.`) };
    const model = link.model || profile.defaultModel;
    const driver = pick(this.driversOf(profile));
    if (!driver) return { profile, model: model ?? '', err: new LlmError({ kind: 'unsupported', profile: profile.name, driver: profile.driver }, `Driver "${profile.driver}" has no chat support.`) };
    if (!model) return { profile, model: '', err: new LlmError({ kind: 'config', profile: profile.name, driver: profile.driver }, `Profile "${profile.name}" has no chat model.`) };
    return { profile, model, driver };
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
    const waitStarted = this.now();
    const slot = await this.deps.cap.acquire(p.name, p.maxInflight, this.leaseMs(p), base.opts.signal, budget.remainingMs());
    if (slot) return slot;
    // A task in `hold` throws `llm.capacity.held` and tries no next link.
    const held = this.config.hold.includes(base.task);
    const facts = { kind: 'capacity' as const, profile: p.name, driver: p.driver, model };
    const err = held
      ? new LlmError(facts, `Profile "${p.name}" stayed at its cap of ${p.maxInflight} calls, and task "${base.task}" is in llm.hold.`, { code: 'llm.capacity.held' })
      : new LlmError(facts, `Profile "${p.name}" stayed at its cap of ${p.maxInflight} calls.`);
    await this.record(base, { profile: p, model, position, attempt: 1 }, waitStarted, undefined, err);
    if (held) throw err;
    failures.push({ profile: p.name, model, err });
    if (budget.spent()) throw budget.error(failures);
    return null;
  }

  /** Runs a call with no stream through the attempt loop. */
  private async walk<D, T>(
    base: RowBase,
    pick: (d: Drivers) => D | undefined,
    run: (driver: D, a: Attempt) => Promise<Outcome<T>>,
    check?: (value: T, a: Attempt) => T,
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
   * runs on each outcome; its failure keeps the usage of the outcome in the ledger row.
   */
  private async *attempts<D, T, E extends { type: string }>(
    base: RowBase,
    pick: (d: Drivers) => D | undefined,
    run: (driver: D, a: Attempt) => AsyncGenerator<E, Outcome<T> | undefined>,
    check?: (value: T, a: Attempt) => T,
  ): AsyncGenerator<E, { value: T; route: RouteInfo }> {
    const { limits, budget } = this.limitsOf(base.task, base.opts);
    const { links, source } = this.chainOf(base.task, base.opts);
    const failures: LinkFailure[] = [];
    for (const [position, link] of links.entries()) {
      const prep = this.prepare(link, pick);
      if ('err' in prep) {
        if (prep.profile) await this.record(base, { profile: prep.profile, model: prep.model || '-', position, attempt: 1 }, this.now(), undefined, prep.err);
        failures.push({ profile: link.profile, model: prep.model, err: prep.err });
        continue;
      }
      const { profile, model, driver } = prep;
      const slot = await this.slotOf(base, { profile, model, position }, budget, failures);
      if (!slot) continue;
      try {
        for (let attempt = 1; ; attempt++) {
          if (budget.spent()) throw budget.error(failures);
          const started = this.now();
          const facts = { profile: profile.name, driver: profile.driver, model };
          const timer = this.timer(limits, budget, base.opts.signal, facts);
          let emitted = false;
          let out: Outcome<T> | undefined;
          let err: LlmError;
          try {
            const apiKey = await timer.race(this.apiKeyOf(profile));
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
            const value = check ? check(out.value, a) : out.value;
            await this.record(base, { profile, model, position, attempt }, started, out, undefined);
            return { value, route: { task: base.task, source, profile: profile.name, driver: profile.driver, model: out.model, position, attempt } };
          } catch (e) {
            if (e instanceof AcceptRaised) {
              await this.record(base, { profile, model, position, attempt }, started, out, new LlmError({ ...facts, kind: 'other' }, e.message));
              throw e.raised;
            }
            err = asLlmError(timer.errorOf(e), facts, base.opts.signal);
          } finally {
            timer.dispose();
          }
          await this.record(base, { profile, model, position, attempt }, started, out, err);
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

  /** The driver call of a chat request on one link, with the route flags and the profile applied. */
  private chatCall(req: ChatRequest, a: Attempt): ChatCall {
    const signal = a.signal;
    const flags = new Set(a.link.flags);
    const { system, messages, schema } = assemble(req);
    let thinking = req.thinking;
    if (flags.has('nothink')) thinking = 'off';
    if (flags.has('think')) thinking = 'on';
    const noCache = flags.has('nocache');
    const call: ChatCall = {
      model: a.model,
      ...(a.apiKey ? { apiKey: a.apiKey } : {}),
      ...(signal ? { signal } : {}),
      ...(system ? { system } : {}),
      ...(req.systemCache && !noCache ? { systemCache: req.systemCache } : {}),
      messages: noCache ? messages.map((m) => (m.role === 'user' && typeof m.content !== 'string' ? { ...m, content: m.content.map(({ cache: _c, ...p }) => p as ContentPart) } : m)) : messages,
      ...(req.tools ? { tools: req.tools } : {}),
      ...(req.toolChoice ? { toolChoice: req.toolChoice } : {}),
      ...(req.maxTokens ? { maxTokens: req.maxTokens } : {}),
      ...(req.temperature !== undefined && !flags.has('notemp') ? { temperature: req.temperature } : {}),
      ...(schema ? { schema, schemaMode: a.profile.bindsSchema && !flags.has('json') ? 'bind' : 'prompt' } : {}),
      ...(thinking ? { thinking } : {}),
      ...(req.effort ? { effort: req.effort } : {}),
      ...(req.providerOptions ? { providerOptions: req.providerOptions } : {}),
      ...(req.profileOptions ? { profileOptions: req.profileOptions } : {}),
    };
    return call;
  }

  /**
   * Checks a chat answer: a refusal, a blank answer and a schema answer that is not JSON fail, and
   * then `accept` of the request decides. Gives the answer with its parsed JSON.
   */
  private checkChat(answer: ChatAnswer, a: Attempt, accept: ChatRequest['accept']): ChatAnswer {
    const { result, call } = answer;
    const facts = { driver: a.profile.driver, profile: a.profile.name, model: a.model };
    if (result.stopReason === 'refusal') throw new LlmError({ ...facts, kind: 'refusal' }, `The model refused the request${result.text ? `: ${result.text.slice(0, 200)}` : ''}.`);
    if (!result.text && result.toolCalls.length === 0) throw new LlmError({ ...facts, kind: 'blank' }, 'The model gave a blank answer.');
    const json = call.schema && result.toolCalls.length === 0 ? parseJsonAnswer(result.text, facts) : undefined;
    if (accept) {
      let reason: string | undefined;
      try {
        reason = accept(result, json);
      } catch (err) {
        throw new AcceptRaised(err);
      }
      if (typeof reason === 'string') {
        const why = reason === '' ? 'rejected by the answer check' : reason.slice(0, 200);
        throw new LlmError({ ...facts, kind: 'rejected' }, `The answer check rejected the answer: ${why}`, { code: 'llm.answer.rejected' });
      }
    }
    return json === undefined ? { result, call } : { result, call, json };
  }

  /** Runs a chat task. See the class comment for the chain rules. */
  async chat(task: string, req: ChatRequest, opts: CallOptions = {}): Promise<LlmChatResult> {
    const base: RowBase = { task, requestChars: requestChars(assemble(req)), prompt: req.prompt, opts };
    const { value, route } = await this.walk(
      base,
      (d) => d.chat,
      async (driver, a): Promise<Outcome<ChatAnswer>> => {
        const call = this.chatCall(req, a);
        const result = await driver.chat(call);
        return { value: { result, call }, usage: result.usage, model: result.model, responseChars: result.text.length };
      },
      (answer, a) => this.checkChat(answer, a, req.accept),
    );
    return { ...value.result, ...(value.json === undefined ? {} : { json: value.json }), route };
  }

  /**
   * Streams a chat task. Retry and failover work as in `chat` until the first text or tool-call
   * event; after it, a failure ends the stream with the error. The last event is `finish` with an
   * LlmChatResult. Thinking deltas do not block a failover. The attempt timeout of the task
   * covers the whole stream of one attempt. A request with `accept` throws `llm.request.invalid`,
   * because a stream sends text before the check.
   */
  async *stream(task: string, req: ChatRequest, opts: CallOptions = {}): AsyncGenerator<LlmEvent> {
    if (req.accept) throw new LlmError({ kind: 'invalid_request' }, 'A stream request cannot carry accept: the stream sends text before the answer check runs. Use chat.');
    const base: RowBase = { task, requestChars: requestChars(assemble(req)), prompt: req.prompt, opts };
    const { value, route } = yield* this.attempts(
      base,
      (d) => (d.chat?.supports('stream') ? d.chat : undefined),
      (driver, a) => this.streamSteps(req, driver, a),
      (answer, a) => this.checkChat(answer, a, undefined),
    );
    yield { type: 'finish', result: { ...value.result, ...(value.json === undefined ? {} : { json: value.json }), route } };
  }

  /** The steps of one stream attempt: the driver events, then the answer of `finish`. */
  private async *streamSteps(req: ChatRequest, driver: ChatDriver, a: Attempt): AsyncGenerator<StreamEvent, Outcome<ChatAnswer> | undefined> {
    const call = this.chatCall(req, a);
    for await (const ev of driver.stream(call)) {
      if (ev.type === 'finish') {
        const final = ev.result;
        return { value: { result: final, call }, usage: final.usage, model: final.model, responseChars: final.text.length };
      }
      yield ev;
    }
    return undefined;
  }

  /** The prompt folder as it is on disk, without overrides. Throws when no folder is configured. */
  promptFolder(): PromptLibrary {
    const lib = this.deps.prompts;
    if (!lib) throw new LlmError({ kind: 'config' }, 'No prompt folder is configured: set llm.prompts.dir.', { code: 'llm.prompts.missing' });
    return lib;
  }

  /** The prompt folder with the newest overrides applied. Throws when no folder is configured. */
  async library(): Promise<PromptLibrary> {
    const lib = this.promptFolder();
    return this.deps.overrides ? this.deps.overrides.library(lib) : lib;
  }

  /** Renders the prompt call `name` (as `chat/reply`) with `variables`. */
  async prompt(name: string, variables: Record<string, unknown> = {}): Promise<RenderedPrompt> {
    return (await this.library()).load(name).messages(variables);
  }

  /**
   * Renders the prompt call `name` and runs it as a chat on its task (frontmatter `task`, else
   * `service`). The call's schema is the answer schema. `req` adds tools, limits and more messages.
   */
  async run(name: string, variables: Record<string, unknown>, req: Omit<ChatRequest, 'prompt'> = {}, opts: CallOptions = {}): Promise<LlmChatResult> {
    const prompt = await this.prompt(name, variables);
    return this.chat(prompt.task, { ...req, prompt }, opts);
  }
}
