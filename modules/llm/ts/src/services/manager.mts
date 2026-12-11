// The llm service: profiles, task routing, retry and failover, the ledger, prices, prompts and the concurrency cap.
import { BootError, type Clock, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { LlmConfig } from '../config.mts';
import { type AnswerSchema, type ChatCall, type ChatDriver, type ChatEvent, type ChatMessage, type ChatResult, type ContentPart, toolText } from '../drivers/chat/contract.mts';
import { AttemptLedger } from './attempt-ledger.mts';
import { AcceptRaised, AttemptLoop } from './attempt-loop.mts';
import type { Attempt, Outcome, RowBase } from './attempt-types.mts';
import type { ConcurrencyCap } from './concurrency.mts';
import { LlmError } from './errors.mts';
import type { LedgerSink } from './ledger.mts';
import type { TaskLimits } from './limits.mts';
import { MaxTokensDefault } from './max-tokens.mts';
import type { PriceSource } from './prices.mts';
import { DEFAULT_LLM_POLICIES, type LlmPolicies } from './policies.mts';
import { ProfileDrivers } from './profile-drivers.mts';
import { buildProfile, type DriverFactories, type Profile } from './profiles.mts';
import type { PromptLibrary, RenderedPrompt } from './prompts.mts';
import { checkRouting, parseChain, type RouteSource, type Routing } from './routing.mts';
import type { ProfileOptions, ProviderOptions } from './types.mts';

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
  /** Replacements of the failover, answer check and chain walk decisions. Each absent one keeps its default. */
  policies?: Partial<LlmPolicies>;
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

/** A chat answer and its driver call. After the checks, `json` holds the parsed answer of a schema request. */
interface ChatAnswer {
  result: ChatResult;
  call: ChatCall;
  json?: unknown;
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

/**
 * The llm service. Each call names a task; the routing gives the chain of links. The service walks
 * the chain: it retries a link on a 429, a 5xx, a timeout or a network error (with backoff and the
 * provider's `retry-after`), goes to the next link on any other failure, and stops at once on a
 * malformed request (HTTP 400 or 422), which it reports as a caller error (`llm.request.invalid`),
 * unless `onInvalid` of the limits is `next`. A blank answer, a refusal, an answer that does not
 * parse as the schema asks and an answer that `accept` rejects are failures. An answer that stopped
 * at `max_tokens` fails with kind `truncated`, unless `onTruncated` of the limits is `accept`. Each
 * attempt writes one ledger row, failures included; a failed answer keeps its tokens and cost.
 *
 * The class is a facade over composed parts: `ProfileDrivers` builds the driver of each profile,
 * `AttemptLoop` walks the chain, and `AttemptLedger` writes the rows.
 */
export class LlmManager {
  readonly profiles: Map<string, Profile>;
  private readonly routing: Routing;
  private readonly profileDrivers: ProfileDrivers;
  private readonly loop: AttemptLoop;
  private readonly policies: LlmPolicies;
  private readonly maxTokens: MaxTokensDefault;

  constructor(
    readonly config: LlmConfig,
    private readonly deps: LlmDeps = {},
  ) {
    this.policies = { ...DEFAULT_LLM_POLICIES, ...deps.policies };
    this.maxTokens = new MaxTokensDefault(config.maxTokensDefault, deps.log);
    this.profiles = new Map(Object.entries(config.profiles).map(([name, cfg]) => [name, buildProfile(name, cfg, deps.fetch)]));
    this.routing = { tasks: config.tasks, overrides: config.overrides, limits: config.limits, ...(config.fallback ? { fallback: config.fallback } : {}) };
    this.profileDrivers = new ProfileDrivers(this.profiles, deps.keys);
    const now = (): number => deps.now?.() ?? systemClock.now();
    const ledger = new AttemptLedger(config, { ledger: deps.ledger, prices: deps.prices, log: deps.log, now });
    this.loop = new AttemptLoop(config, this.routing, this.profileDrivers, ledger, { cap: deps.cap, sleep: deps.sleep, clock: deps.clock, random: deps.random, now, policies: this.policies });
  }

  /** Adds or replaces a driver. Profiles that name it build it at their next call. */
  extend(driver: string, factories: DriverFactories): this {
    this.profileDrivers.extend(driver, factories);
    return this;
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
   * every chain parses, names configured profiles and known flags, every link has a model, every
   * file of the prompt folder follows the format, and every name in `hold` is a routed task.
   * Throws BootError that names the key.
   */
  checkDrivers(): void {
    this.checkProfiles();
    const problems = checkRouting(this.routing, [...this.profiles.keys()]);
    if (problems.length > 0) {
      const first = problems[0] as { key: string; reason: string };
      throw this.bootError(first.key, first.reason);
    }
    this.checkChainModels();
    this.checkPromptsAndHold();
  }

  private checkProfiles(): void {
    for (const [name, p] of this.profiles) {
      if (!this.profileDrivers.knows(p.driver)) throw this.bootError(`llm.profiles.${name}.driver`, `names driver "${p.driver}", which is not known (known: ${this.profileDrivers.known().join(', ')})`);
      try {
        this.profileDrivers.driversOf(p);
      } catch (err) {
        const key = err instanceof LlmError && typeof err.context['key'] === 'string' ? err.context['key'] : 'driver';
        throw this.bootError(`llm.profiles.${name}.${key}`, `is missing or invalid (${messageOf(err)})`, err);
      }
      if (p.maxInflight && !this.deps.cap) throw this.bootError(`llm.profiles.${name}.maxInflight`, 'needs the cache module, and CACHE is not bound');
    }
  }

  private checkChainModels(): void {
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
  }

  private checkPromptsAndHold(): void {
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

  /** The chat driver of a profile, for tests and for `lw llm probe`. */
  chatDriver(profile: string): ChatDriver | undefined {
    return this.profileDrivers.chatDriver(profile);
  }

  /** The API key of a profile, read now from the key store. Undefined for a profile without keyRef. */
  async apiKeyOf(p: Profile): Promise<string | undefined> {
    return this.profileDrivers.apiKeyOf(p);
  }
  /** The driver call of a chat request on one link, with the route flags and the profile applied. */
  private chatCall(task: string, req: ChatRequest, a: Attempt): ChatCall {
    const signal = a.signal;
    const maxTokens = this.maxTokens.of(task, req.maxTokens || undefined, a);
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
      ...(maxTokens ? { maxTokens } : {}),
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
   * Checks a chat answer: a cut-off answer fails first, then the answer check policy runs (by
   * default a refusal, a blank answer and a schema answer that is not JSON fail), and then `accept`
   * of the request decides. Gives the answer with its parsed JSON.
   */
  private checkChat(answer: ChatAnswer, a: Attempt, limits: TaskLimits, accept: ChatRequest['accept']): ChatAnswer {
    const { result, call } = answer;
    const facts = { driver: a.profile.driver, profile: a.profile.name, model: a.model };
    if (result.stopReason === 'max_tokens' && limits.onTruncated !== 'accept') {
      throw new LlmError({ ...facts, kind: 'truncated' }, 'The answer stopped at the max_tokens limit.');
    }
    const { json } = this.policies.answerCheck({ result, call, facts });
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

  /** The request with the effort of `llm.effort.<task>` when it sets none. */
  private withEffort(task: string, req: ChatRequest): ChatRequest {
    const effort = this.config.effort[task];
    return req.effort || !effort ? req : { ...req, effort };
  }

  /** Runs a chat task. See the class comment for the chain rules. */
  async chat(task: string, ask: ChatRequest, opts: CallOptions = {}): Promise<LlmChatResult> {
    const req = this.withEffort(task, ask);
    const base: RowBase = { task, requestChars: requestChars(assemble(req)), prompt: req.prompt, opts };
    const { value, route } = await this.loop.walk(
      base,
      (d) => d.chat,
      async (driver, a): Promise<Outcome<ChatAnswer>> => {
        const call = this.chatCall(task, req, a);
        const result = await driver.chat(call);
        return { value: { result, call }, usage: result.usage, model: result.model, responseChars: result.text.length, stopReason: result.stopReason };
      },
      (answer, a, limits) => this.checkChat(answer, a, limits, req.accept),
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
  async *stream(task: string, ask: ChatRequest, opts: CallOptions = {}): AsyncGenerator<LlmEvent> {
    const req = this.withEffort(task, ask);
    if (req.accept) throw new LlmError({ kind: 'invalid_request' }, 'A stream request cannot carry accept: the stream sends text before the answer check runs. Use chat.');
    const base: RowBase = { task, requestChars: requestChars(assemble(req)), prompt: req.prompt, opts };
    const { value, route } = yield* this.loop.attempts(
      base,
      (d) => (d.chat?.supports('stream') ? d.chat : undefined),
      (driver, a) => this.streamSteps(task, req, driver, a),
      (answer, a, limits) => this.checkChat(answer, a, limits, undefined),
    );
    yield { type: 'finish', result: { ...value.result, ...(value.json === undefined ? {} : { json: value.json }), route } };
  }

  /** The steps of one stream attempt: the driver events, then the answer of `finish`. */
  private async *streamSteps(task: string, req: ChatRequest, driver: ChatDriver, a: Attempt): AsyncGenerator<StreamEvent, Outcome<ChatAnswer> | undefined> {
    const call = this.chatCall(task, req, a);
    for await (const ev of driver.stream(call)) {
      if (ev.type === 'finish') {
        const final = ev.result;
        return { value: { result: final, call }, usage: final.usage, model: final.model, responseChars: final.text.length, stopReason: final.stopReason };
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
