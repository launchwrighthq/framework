// The routing rules of the status app: the first rule that matches an event sets its severity,
// adds labels or drops it.
import type { StatusRule } from '../config.mts';
import type { StatusEvent } from './event.mts';

/** A key glob as a RegExp: `*` matches any text, `?` one character, the rest is literal. */
export function globPattern(glob: string): RegExp {
  const source = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${source}$`);
}

/** True when `key` matches the glob `pattern`. */
export function keyMatches(pattern: string, key: string): boolean {
  return globPattern(pattern).test(key);
}

// A copy without the `g` and `y` flags, because those make test() depend on the last call.
const matchesValue = (want: string | RegExp, have: string | undefined): boolean =>
  have !== undefined && (typeof want === 'string' ? want === have : new RegExp(want.source, want.flags.replace(/[gy]/g, '')).test(have));

/** True when every match field of `rule` matches `event`. `from` and `subject` need a mail. */
export function ruleMatches(rule: StatusRule, event: StatusEvent): boolean {
  if (rule.source !== undefined && rule.source !== event.source) return false;
  if (rule.key !== undefined && !keyMatches(rule.key, event.key)) return false;
  for (const [name, want] of Object.entries(rule.labels ?? {})) {
    if (!matchesValue(want, event.labels?.[name])) return false;
  }
  if (rule.from !== undefined && !matchesValue(rule.from, event.mail?.from)) return false;
  if (rule.subject !== undefined && !matchesValue(rule.subject, event.mail?.subject)) return false;
  return true;
}

/** The event after the rules, and whether a rule dropped it. */
export interface RuleOutcome {
  event: StatusEvent;
  dropped: boolean;
  /** The index of the rule that matched, or undefined. */
  rule: number | undefined;
}

/**
 * Applies the first rule that matches. A mail that no rule matches gets severity `warning`,
 * whatever its source said.
 */
export function applyRules(rules: readonly StatusRule[], event: StatusEvent): RuleOutcome {
  const index = rules.findIndex((r) => ruleMatches(r, event));
  const rule = rules[index];
  if (rule === undefined) {
    return { event: event.source === 'mail' ? { ...event, severity: 'warning' } : event, dropped: false, rule: undefined };
  }
  const labels = rule.addLabels === undefined ? event.labels : { ...event.labels, ...rule.addLabels };
  const next: StatusEvent = {
    ...event,
    ...(rule.severity === undefined ? {} : { severity: rule.severity }),
    ...(labels === undefined ? {} : { labels }),
  };
  return { event: next, dropped: rule.drop === true, rule: index };
}
