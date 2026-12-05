// The `_redirects` and `_headers` rules of a static site as Bunny edge rules with Url triggers.
// A Url trigger pattern is `scheme://host/path` without the query, and `*` matches any characters
// (https://docs.bunny.net/cdn/edge-rules/trigger-path). `%{Path.N}` is path segment N of the
// request (https://docs.bunny.net/cdn/edge-rules/variable-expansion).
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { UrlRule } from '../drivers/staticSite/contract.mts';

/** Edge rule action types (`EdgeRuleActionType`): 1 redirect, 5 set response header. */
export const ACTION_REDIRECT = 1;
export const ACTION_SET_RESPONSE_HEADER = 5;
/** Pattern matching types of a trigger and of a rule: 0 any, 1 all, 2 none. */
const MATCH_ANY = 0;
const MATCH_ALL = 1;
const MATCH_NONE = 2;
/** The Url trigger type. */
const TRIGGER_URL = 0;

export interface BunnyTrigger {
  Type: number;
  PatternMatches: string[];
  PatternMatchingType: number;
}

/** The body of `POST /pullzone/{id}/edgerules/addOrUpdate`. */
export interface BunnyEdgeRuleBody {
  Guid?: string;
  ActionType: number;
  ActionParameter1: string;
  ActionParameter2: string;
  Triggers: BunnyTrigger[];
  TriggerMatchingType: number;
  Description: string;
  Enabled: boolean;
}

/** A `_redirects` or `_headers` path in Bunny wildcard form. */
export interface BunnyPath {
  /** The path with each `:name` and the splat as `*`. */
  wild: string;
  /** Per `:name`, the path with two `*` segments in its place: a URL that matches one has more than one segment there. */
  wider: string[];
  /** The variable of each name: `%{Path.N}` for `:name`, `%{Path.N-}` for `splat` (N counts segments from 0). */
  vars: Map<string, string>;
}

const NAME = /^:([A-Za-z_][A-Za-z0-9_]*)$/;

function refuse(rule: string, reason: string): LaunchwrightError {
  return new LaunchwrightError('edge.staticSite.placeholder', `Bunny cannot serve the rule "${rule}": ${reason}`, { context: { rule } });
}

/**
 * The Bunny form of `path`. A `:name` placeholder must be a whole segment. A `*` splat must be the
 * last segment, and a path with a splat has no `:name`, because a Bunny `*` also matches `/`.
 * Any other shape throws `edge.staticSite.placeholder` with the rule.
 */
export function bunnyPath(path: string, rule: string): BunnyPath {
  if (!path.startsWith('/')) throw refuse(rule, 'the path does not start with /');
  const segments = path.slice(1).split('/');
  const vars = new Map<string, string>();
  const names: number[] = [];
  const wild = segments.map((seg, i) => {
    const name = NAME.exec(seg)?.[1];
    if (name !== undefined) {
      vars.set(name, `%{Path.${i}}`);
      names.push(i);
      return '*';
    }
    if (seg === '*' && i === segments.length - 1) {
      vars.set('splat', `%{Path.${i}-}`);
      return '*';
    }
    if (seg.includes(':') || seg.includes('*')) throw refuse(rule, `the segment "${seg}" is not a whole :name placeholder or a final * splat`);
    return seg;
  });
  if (vars.has('splat') && names.length > 0) throw refuse(rule, 'a path with a * splat cannot also hold a :name placeholder');
  const join = (parts: string[]): string => `/${parts.join('/')}`;
  return { wild: join(wild), wider: names.map((n) => join(wild.map((seg, i) => (i === n ? '*/*' : seg)))), vars };
}

/** `to` with each `:name` of the source path as its Bunny variable. An unknown name throws `edge.staticSite.placeholder`. */
export function bunnyTarget(to: string, path: BunnyPath, rule: string): string {
  return to.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_all, name: string) => {
    const value = path.vars.get(name);
    if (value === undefined) throw refuse(rule, `the target names :${name}, which the source path does not hold`);
    return value;
  });
}

/**
 * The triggers of a rule on `path`. Each pattern names the host, so a `*` covers the path only from
 * its first segment. A redirect from `/pricing` so does not match its target `/en/pricing`. With a
 * `:name`, a second trigger refuses a URL that has more than one segment in its place.
 */
export function pathTriggers(hosts: readonly string[], path: BunnyPath): Pick<BunnyEdgeRuleBody, 'Triggers' | 'TriggerMatchingType'> {
  const urls = (p: string): string[] => hosts.map((h) => `*://${h}${p}`);
  const triggers: BunnyTrigger[] = [{ Type: TRIGGER_URL, PatternMatches: urls(path.wild), PatternMatchingType: MATCH_ANY }];
  if (path.wider.length > 0) triggers.push({ Type: TRIGGER_URL, PatternMatches: path.wider.flatMap(urls), PatternMatchingType: MATCH_NONE });
  return { Triggers: triggers, TriggerMatchingType: triggers.length > 1 ? MATCH_ALL : MATCH_ANY };
}

/** The URL rule that an edge rule body sends, as the contract suite reads it. */
export function urlRuleOf(body: BunnyEdgeRuleBody): UrlRule {
  const of = (type: number): string[] => body.Triggers.filter((t) => t.Type === TRIGGER_URL && t.PatternMatchingType === type).flatMap((t) => t.PatternMatches);
  const rule: UrlRule = { any: of(MATCH_ANY), none: of(MATCH_NONE) };
  if (body.ActionType === ACTION_REDIRECT) rule.redirect = { to: body.ActionParameter1, status: Number(body.ActionParameter2) };
  if (body.ActionType === ACTION_SET_RESPONSE_HEADER) rule.header = { name: body.ActionParameter1, value: body.ActionParameter2 };
  return rule;
}
