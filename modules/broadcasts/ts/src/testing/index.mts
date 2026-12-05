// Test helpers of @launchwrighthq/broadcasts, exported as "@launchwrighthq/broadcasts/testing".
import type { CampaignGroups } from '../services/groups.mts';
import type { Translator } from '../services/translate.mts';
import type { Words } from '../services/words.mts';

/** Words with one message per locale of `texts`; the first locale is the fallback. */
export function makeWords(texts: Record<string, string>): Words {
  const locales = Object.keys(texts);
  return { fallback: locales[0] ?? 'en', byLocale: Object.fromEntries(locales.map((l) => [l, { text: texts[l] as string }])) };
}

/**
 * Fixed A/B groups: `tests` maps a test to its groups, and `assign` maps a user id to a group.
 * A user without an entry gets the first group. Bind it as `BROADCAST_GROUPS`.
 */
export function fakeGroups(tests: Record<string, readonly string[]>, assign: Record<string, string> = {}): CampaignGroups {
  return {
    has: (test) => tests[test] !== undefined,
    groups: (test) => tests[test] ?? [],
    async groupOf(test, subject) {
      return assign[subject.userId] ?? (tests[test]?.[0] as string);
    },
  };
}

/** A translator that prefixes the text with the target locale, and records each call. Bind it as `BROADCAST_TRANSLATOR`. */
export function fakeTranslator(): Translator & { calls: Array<{ from: string; to: readonly string[] }> } {
  const calls: Array<{ from: string; to: readonly string[] }> = [];
  return {
    calls,
    async translate(message, from, to) {
      calls.push({ from, to });
      return Object.fromEntries(to.map((l) => [l, { ...message, text: `[${l}] ${message.text}` }]));
    },
  };
}
