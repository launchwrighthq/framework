// The locale segment rule: a locale as it appears in a URL path, and back again.
//
// The rule: lower case; the base language when exactly one supported locale has that base; the
// full tag when more than one does (`zh-cn`, `zh-tw`). The rule is computed from the supported
// list, never written out. The `legacy` map keeps old short segments working after a sibling
// made them ambiguous (`zh` to `zh-TW`). `lw i18n segments` writes the output of this rule into
// a standalone file for the edge app, and a test keeps the two equal.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { baseOf } from './registry.mts';

export interface SegmentRuleOptions {
  /** The supported locales, as BCP 47 tags. */
  locales: string[];
  /** Old segment to the supported locale that owned it. */
  legacy?: Record<string, string>;
}

export interface SegmentRule {
  readonly locales: readonly string[];
  /** The URL segment of a locale: `'ru-RU'` gives `'ru'`, `'zh-TW'` gives `'zh-tw'`. */
  segment(locale: string): string;
  /**
   * The supported locale that a segment names, or undefined for an ordinary path segment.
   * Case-insensitive. Accepts the canonical segment, the full tag and a legacy segment.
   */
  fromSegment(segment: string): string | undefined;
  /** True when more than one supported locale has this base language. */
  ambiguousBase(base: string): boolean;
  /** Every supported locale with its canonical segment, in list order. */
  all(): Array<{ locale: string; segment: string }>;
  /** Every accepted lower-case input mapped to its locale. The standalone file holds this table. */
  table(): Array<[string, string]>;
  /** The legacy map, with lower-case keys. */
  legacy(): Array<[string, string]>;
}

/** Builds the rule. Throws `LaunchwrightError` with `context.key` for a bad locale list or legacy entry. */
export function createSegmentRule(options: SegmentRuleOptions): SegmentRule {
  const locales = [...options.locales];
  if (locales.length === 0) {
    throw new LaunchwrightError('i18n.locales.empty', 'i18n.locales must name at least one locale', { context: { key: 'i18n.locales' } });
  }
  const byLower = new Map<string, string>();
  for (const tag of locales) {
    if (!/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(tag)) {
      throw new LaunchwrightError('i18n.locales.invalid', `i18n.locales: "${tag}" is not a BCP 47 tag`, { context: { key: 'i18n.locales', tag } });
    }
    if (byLower.has(tag.toLowerCase())) {
      throw new LaunchwrightError('i18n.locales.duplicate', `i18n.locales: "${tag}" is listed twice`, { context: { key: 'i18n.locales', tag } });
    }
    byLower.set(tag.toLowerCase(), tag);
  }

  const baseCount = new Map<string, number>();
  for (const tag of locales) baseCount.set(baseOf(tag), (baseCount.get(baseOf(tag)) ?? 0) + 1);
  const ambiguousBase = (base: string): boolean => (baseCount.get(base.toLowerCase()) ?? 0) > 1;
  const segment = (locale: string): string => (ambiguousBase(baseOf(locale)) ? locale.toLowerCase() : baseOf(locale));

  // Every accepted input: the canonical segment, the full tag, then the legacy segments.
  const table = new Map<string, string>();
  for (const tag of locales) {
    table.set(segment(tag), tag);
    table.set(tag.toLowerCase(), tag);
  }
  const legacy = new Map<string, string>();
  for (const [raw, target] of Object.entries(options.legacy ?? {})) {
    const key = raw.toLowerCase();
    const owner = byLower.get(target.toLowerCase());
    if (owner === undefined) {
      throw new LaunchwrightError('i18n.legacy.unknown', `i18n.legacy.${raw}: "${target}" is not in i18n.locales`, {
        context: { key: `i18n.legacy.${raw}` },
      });
    }
    if (table.has(key)) {
      throw new LaunchwrightError('i18n.legacy.shadowed', `i18n.legacy.${raw}: "${raw}" is already the segment of ${table.get(key)}`, {
        context: { key: `i18n.legacy.${raw}` },
      });
    }
    legacy.set(key, owner);
  }
  for (const [key, owner] of legacy) table.set(key, owner);

  return {
    locales,
    segment,
    fromSegment: (raw) => table.get(raw.toLowerCase()),
    ambiguousBase,
    all: () => locales.map((locale) => ({ locale, segment: segment(locale) })),
    table: () => [...table.entries()],
    legacy: () => [...legacy.entries()],
  };
}
