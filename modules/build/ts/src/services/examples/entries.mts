// The example registry: the entries of config `build.examples`, each with its name and its fixture folder.
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { buildConfig, type ExampleConfig } from '../../config.mts';

/** One example of the registry, with every default set. */
export interface ExampleEntry extends Omit<ExampleConfig, 'fixtures'> {
  name: string;
  /** The fixture folder, relative to the project root. */
  fixtures: string;
}

/** The fixture folder of an example that sets no `fixtures`. */
export function defaultFixturesDir(name: string): string {
  return join('examples', name, 'fixtures');
}

/**
 * The entries of `build.examples` in the raw config sections, sorted by name. Throws
 * `build.config.invalid` for a bad section.
 */
export function exampleEntries(sections: Record<string, unknown>): ExampleEntry[] {
  const parsed = buildConfig.safeParse(sections.build);
  if (!parsed.success) {
    throw new LaunchwrightError('build.config.invalid', `Config section build is not valid: ${parsed.error.message}`, { cause: parsed.error });
  }
  return Object.entries(parsed.data.examples)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, entry]) => ({ ...entry, name, fixtures: entry.fixtures ?? defaultFixturesDir(name) }));
}

/** The entry `name` of `build.examples`. Throws `build.example.unknown` with the known names. */
export function exampleEntry(sections: Record<string, unknown>, name: string): ExampleEntry {
  const entries = exampleEntries(sections);
  const found = entries.find((e) => e.name === name);
  if (found !== undefined) return found;
  const known = entries.length === 0 ? 'none' : entries.map((e) => e.name).join(', ');
  throw new LaunchwrightError('build.example.unknown', `Config build.examples has no example ${name}. Examples: ${known}.`, { context: { name } });
}
