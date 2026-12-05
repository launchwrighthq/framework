// The locale registry: one row per BCP 47 tag, as data in `locales.json`. The Python side reads
// the same file. A project adds rows with the `extraLocales` config key.
import data from './locales.json' with { type: 'json' };

export type Direction = 'ltr' | 'rtl';

/** One locale. `name` is the English name, `endonym` the name in the locale itself. */
export interface LocaleInfo {
  tag: string;
  name: string;
  endonym: string;
  dir: Direction;
}

/** The shape of `locales.json`. */
export interface RegistryData {
  locales: LocaleInfo[];
  /** Retired or alternative language subtags, mapped to the subtag the registry uses. */
  languageAliases: Record<string, string>;
  /** Per base language: a later subtag (script or region) to the locale it means. `*` is the default. */
  subtagHints: Record<string, Record<string, string>>;
}

export const REGISTRY_DATA = data as RegistryData;

/** The lower-case language subtag of a tag: `'pt-PT'` gives `'pt'`. */
export function baseOf(tag: string): string {
  return (tag.split('-')[0] ?? tag).toLowerCase();
}

export interface LocaleRegistry {
  /** Every row, in file order, then the extra rows. */
  all(): LocaleInfo[];
  /** The row of `tag`, else the row of its base language with `tag` kept. Case-insensitive. */
  describe(tag: string): LocaleInfo | undefined;
  /** The text direction of `tag`. A tag that the registry does not know is `ltr`. */
  dir(tag: string): Direction;
  readonly languageAliases: ReadonlyMap<string, string>;
  readonly subtagHints: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

/** Builds the registry from `locales.json` plus `extra` rows. An extra row replaces a row with the same tag. */
export function createLocaleRegistry(extra: LocaleInfo[] = [], source: RegistryData = REGISTRY_DATA): LocaleRegistry {
  const rows = new Map<string, LocaleInfo>();
  for (const row of [...source.locales, ...extra]) rows.set(row.tag.toLowerCase(), row);
  const list = [...rows.values()];
  const aliases = new Map(Object.entries(source.languageAliases));
  const hints = new Map(Object.entries(source.subtagHints).map(([base, map]) => [base, new Map(Object.entries(map))] as const));

  function describe(tag: string): LocaleInfo | undefined {
    const exact = rows.get(tag.toLowerCase());
    if (exact) return exact;
    const base = rows.get(baseOf(tag));
    return base ? { ...base, tag } : undefined;
  }

  return {
    all: () => [...list],
    describe,
    dir: (tag) => describe(tag)?.dir ?? 'ltr',
    languageAliases: aliases,
    subtagHints: hints,
  };
}
