// Task routing: the chain syntax of contracts/llm-routing.schema.json, the same in TS and Python.
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type { TaskLimits } from './limits.mts';

/**
 * One link of a chain: `profile[:model][:flags]`, or `profile:[model][:flags]` for a model with a
 * colon. `model` null means the default model of the profile.
 */
export interface RouteLink {
  profile: string;
  model: string | null;
  flags: string[];
}

/** The routing section: the contract object plus a fallback chain. */
export interface Routing {
  tasks: Record<string, string>;
  overrides?: Array<{ when: { locale?: string | undefined; tenant?: string | undefined }; tasks: Record<string, string> }>;
  /** The chain of a task that has no chain of its own. */
  fallback?: string;
  /** The limits of each task, for every chain of the task. */
  limits?: Record<string, TaskLimits>;
}

/** The flags that a link can carry. An unknown flag fails at boot. */
export const KNOWN_FLAGS = ['nothink', 'think', 'json', 'nocache', 'notemp'] as const;
export type RouteFlag = (typeof KNOWN_FLAGS)[number];

/**
 * Other names of a flag, from the flat env grammar. `normalizeChain` maps each to its
 * flag; `parseChain` and the contract know only `KNOWN_FLAGS`.
 */
export const FLAG_ALIASES: Readonly<Record<string, RouteFlag>> = Object.freeze({ 'thinking-disabled': 'nothink', 'no-thinking': 'nothink', nothink: 'nothink' });

export const MAX_LINKS = 8;
const PROFILE = /^[a-z][a-z0-9_-]*$/;
const MODEL = /^[A-Za-z0-9._/@+-]*$/;
const FLAGS = /^[a-z][a-z0-9_]*(,[a-z][a-z0-9_]*)*$/;
const TASK = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;

/** The chain pattern of the contract, for a check that the parser agrees with it. */
export const CHAIN_PATTERN =
  /^[a-z][a-z0-9_-]*(:([A-Za-z0-9._/@+-]*|\[[^\]\s|]+\])(:[a-z][a-z0-9_]*(,[a-z][a-z0-9_]*)*)?)?(\|[a-z][a-z0-9_-]*(:([A-Za-z0-9._/@+-]*|\[[^\]\s|]+\])(:[a-z][a-z0-9_]*(,[a-z][a-z0-9_]*)*)?)?){0,7}$/;

function invalid(chain: string, reason: string): LaunchwrightError {
  return new LaunchwrightError('llm.route.invalid', `Invalid chain "${chain}": ${reason}.`, { context: { chain, reason } });
}

/**
 * The profile, model and flags of a link. A model in brackets (`local:[llama3.1:8b]`) may hold a
 * colon; the brackets are not part of it.
 */
function partsOf(chain: string, link: string): [string, string | undefined, string | undefined] {
  const colon = link.indexOf(':');
  if (colon < 0 || link[colon + 1] !== '[') {
    const parts = link.split(':');
    if (parts.length > 3) throw invalid(chain, `link "${link}" has more than three parts`);
    const [profile = '', model, flags] = parts;
    if (model !== undefined && !MODEL.test(model)) throw invalid(chain, `link "${link}" has an invalid model`);
    return [profile, model, flags];
  }
  const close = link.indexOf(']', colon);
  if (close < 0) throw invalid(chain, `link "${link}" opens a bracket and does not close it`);
  if (close === colon + 2) throw invalid(chain, `link "${link}" has empty brackets`);
  const tail = link.slice(close + 1);
  if (tail !== '' && !tail.startsWith(':')) throw invalid(chain, `link "${link}" has text after the closing bracket`);
  if (tail.slice(1).includes(':')) throw invalid(chain, `link "${link}" has more than three parts`);
  return [link.slice(0, colon), link.slice(colon + 2, close), tail === '' ? undefined : tail.slice(1)];
}

/**
 * Parses a chain such as `anthropic:claude-opus-4-8|openai::json|local:[llama3.1:8b]:nothink`.
 * Throws `llm.route.invalid` with the reason. Spaces are not allowed. The parser does not check
 * the flag names: see `checkFlags`.
 */
export function parseChain(chain: string): RouteLink[] {
  if (chain === '') throw invalid(chain, 'it is empty');
  if (/\s/.test(chain)) throw invalid(chain, 'it has a space');
  const links = chain.split('|');
  if (links.length > MAX_LINKS) throw invalid(chain, `it has ${links.length} links, at most ${MAX_LINKS} are allowed`);
  return links.map((link) => {
    const [profile, model, flags] = partsOf(chain, link);
    if (!PROFILE.test(profile)) throw invalid(chain, `link "${link}" has no valid profile name`);
    if (flags !== undefined && !FLAGS.test(flags)) throw invalid(chain, `link "${link}" has invalid flags`);
    return { profile, model: model ? model : null, flags: flags === undefined ? [] : flags.split(',') };
  });
}

/**
 * Formats links back to the chain syntax. `formatChain(parseChain(s))` gives `s` in canonical form.
 * A model with a character outside the plain set goes in brackets.
 */
export function formatChain(links: RouteLink[]): string {
  return links
    .map((l) => {
      const model = l.model && !MODEL.test(l.model) ? `[${l.model}]` : (l.model ?? '');
      if (l.flags.length > 0) return `${l.profile}:${model}:${l.flags.join(',')}`;
      return model ? `${l.profile}:${model}` : l.profile;
    })
    .join('|');
}

/** The flag of a known flag or an alias, in lower case, or undefined for another word. */
function flagOf(word: string): RouteFlag | undefined {
  const lower = word.toLowerCase();
  return FLAG_ALIASES[lower] ?? KNOWN_FLAGS.find((f) => f === lower);
}

/** The flags of a part such as `json,thinking-disabled`, or undefined when a word is not a flag. */
function flagsOf(part: string): RouteFlag[] | undefined {
  const words = part.split(',').filter((w) => w !== '');
  const flags = words.map(flagOf);
  return words.length > 0 && flags.every((f) => f !== undefined) ? (flags as RouteFlag[]) : undefined;
}

/** A link with a model in brackets: the flag aliases of its tail become flags, and the model stays as it is. */
function normalizeBracketLink(link: string, colon: number, close: number): string {
  const profile = link.slice(0, colon).trim().toLowerCase();
  const tail = link.slice(close + 1).trim();
  const flags = tail.startsWith(':') ? flagsOf(tail.slice(1).split(':').join(',')) : undefined;
  if (flags === undefined) return `${profile}${link.slice(colon, close + 1)}${tail}`;
  return `${profile}${link.slice(colon, close + 1)}:${[...new Set(flags)].join(',')}`;
}

function normalizeLink(chain: string, link: string): string {
  const colon = link.indexOf(':');
  const close = link.indexOf(']', colon);
  if (colon >= 0 && link[colon + 1] === '[' && close > colon) return normalizeBracketLink(link, colon, close);
  const parts = link.split(':').map((p) => p.trim());
  const profile = (parts.shift() as string).toLowerCase();
  const flags: RouteFlag[] = [];
  // Flags come off the tail; the rest is the model id. An alias is a flag in any place. A
  // known flag is one only after a model part, so `openai:json` keeps model `json`.
  for (;;) {
    const last = parts.at(-1);
    const tail = last === undefined ? undefined : flagsOf(last);
    if (last === undefined || tail === undefined) break;
    if (parts.length < 2 && !last.split(',').every((w) => w === '' || Object.hasOwn(FLAG_ALIASES, w.toLowerCase()))) break;
    flags.unshift(...tail);
    parts.pop();
  }
  const model = parts.join(':');
  if (model.includes(':')) {
    throw invalid(chain, `link "${link}" names model "${model}", which holds a colon: write such a model in brackets, as profile:[model], and a flag is one of ${KNOWN_FLAGS.join(', ')} or ${Object.keys(FLAG_ALIASES).join(', ')}`);
  }
  const unique = [...new Set(flags)];
  if (unique.length > 0) return `${profile}:${model}:${unique.join(',')}`;
  return model ? `${profile}:${model}` : profile;
}

/**
 * A chain of the flat env grammar in the contract form: no spaces around `|` and `:`, a
 * lower-case profile, and each flag alias (`deepseek:deepseek-v4-flash:thinking-disabled`) as its
 * flag. Only a known flag or an alias is a flag: another part after the model stays in the model
 * id, and a model id with a colon (`openrouter:deepseek/deepseek-r1:free`) throws
 * `llm.route.invalid`, because a plain model holds no colon. A model in brackets
 * (`local:[llama3.1:8b]:thinking-disabled`) keeps its colon. A chain in the contract form comes
 * back as it is. `parseChain` checks the result.
 */
export function normalizeChain(chain: string): string {
  return chain
    .split('|')
    .map((link) => link.trim())
    .filter((link) => link !== '')
    .map((link) => normalizeLink(chain, link))
    .join('|');
}

/** The flags of the links that are not in KNOWN_FLAGS. */
export function unknownFlags(links: RouteLink[]): string[] {
  return [...new Set(links.flatMap((l) => l.flags).filter((f) => !(KNOWN_FLAGS as readonly string[]).includes(f)))];
}

/** True for a valid task name, for example `text.translate`. */
export function isTaskName(task: string): boolean {
  return TASK.test(task);
}

/** One problem of a routing section: the config key and the reason. */
export interface RoutingProblem {
  key: string;
  reason: string;
}

/**
 * Checks every chain of a routing section against the syntax, the known flags and the profile
 * names. Returns the problems; an empty list means the routing is valid. `prefix` is the config path.
 */
export function checkRouting(routing: Routing, profiles: string[], prefix = 'llm'): RoutingProblem[] {
  const problems: RoutingProblem[] = [];
  const check = (key: string, chain: string): void => {
    let links: RouteLink[];
    try {
      links = parseChain(chain);
    } catch (err) {
      problems.push({ key, reason: messageOf(err) });
      return;
    }
    const flags = unknownFlags(links);
    if (flags.length > 0) problems.push({ key, reason: `chain "${chain}" has unknown flags ${flags.join(', ')} (known: ${KNOWN_FLAGS.join(', ')})` });
    for (const l of links) {
      if (!profiles.includes(l.profile)) {
        problems.push({ key, reason: `chain "${chain}" names profile "${l.profile}", which is not configured (configured: ${profiles.join(', ') || 'none'})` });
      }
    }
  };
  const tasks = (map: Record<string, string>, at: string): void => {
    for (const [task, chain] of Object.entries(map)) {
      if (!isTaskName(task)) problems.push({ key: `${at}.${task}`, reason: `"${task}" is not a valid task name` });
      check(`${at}.${task}`, chain);
    }
  };
  tasks(routing.tasks, `${prefix}.tasks`);
  (routing.overrides ?? []).forEach((o, i) => tasks(o.tasks, `${prefix}.overrides.${i}.tasks`));
  for (const task of Object.keys(routing.limits ?? {})) {
    if (!isTaskName(task)) problems.push({ key: `${prefix}.limits.${task}`, reason: `"${task}" is not a valid task name` });
  }
  if (routing.fallback !== undefined) check(`${prefix}.fallback`, routing.fallback);
  return problems;
}

/** Who the call is for. A tenant override wins over a locale override. */
export interface RouteContext {
  tenant?: string;
  locale?: string;
}

/** Where a chain came from: a request override, an override rule, the task, or the fallback. */
export type RouteSource = 'request' | 'override' | 'task' | 'fallback';

/**
 * The chain of a task. Order: the request chain, the first matching override with a tenant, the
 * first matching override with only a locale, the task chain, the fallback chain. An override with
 * a tenant and a locale needs both to match. A locale rule matches the exact locale, and a rule of
 * only a language matches each locale of it (`hi` matches `hi-IN`). Throws `llm.task.unrouted`
 * when nothing applies.
 */
export function resolveChain(routing: Routing, task: string, ctx: RouteContext = {}, requestChain?: string): { links: RouteLink[]; source: RouteSource; chain: string } {
  if (requestChain !== undefined) return { links: parseChain(requestChain), source: 'request', chain: requestChain };
  const overrides = routing.overrides ?? [];
  if (ctx.tenant) {
    const hit = overrides.find(
      (o) => o.when.tenant === ctx.tenant && (o.when.locale === undefined || localeMatches(o.when.locale, ctx.locale)) && o.tasks[task],
    );
    if (hit) return { links: parseChain(hit.tasks[task] as string), source: 'override', chain: hit.tasks[task] as string };
  }
  if (ctx.locale) {
    const hit = overrides.find((o) => o.when.tenant === undefined && localeMatches(o.when.locale, ctx.locale) && o.tasks[task]);
    if (hit) return { links: parseChain(hit.tasks[task] as string), source: 'override', chain: hit.tasks[task] as string };
  }
  const own = routing.tasks[task];
  if (own) return { links: parseChain(own), source: 'task', chain: own };
  if (routing.fallback) return { links: parseChain(routing.fallback), source: 'fallback', chain: routing.fallback };
  throw new LaunchwrightError('llm.task.unrouted', `Task "${task}" has no chain and there is no fallback chain. Set llm.tasks.${task} or llm.fallback.`, {
    context: { task },
  });
}

function localeMatches(rule: string | undefined, locale: string | undefined): boolean {
  if (!rule || !locale) return false;
  return rule === locale || (!rule.includes('-') && locale.split('-')[0] === rule);
}
