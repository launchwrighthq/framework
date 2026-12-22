// Reads and edits section `apps` of `launchwright.config.ts` as text, with no code run.
// `lw check` and tab completion read the apps this way; `lw add app` and
// `lw add <module> --app` edit them. Section `apps` must be a literal: strings, lists and objects.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_APPS } from '@launchwrighthq/kernel';
import { entries, type Entry, insertEntry, keyText, matching, objectAt, quoted, rootObject } from './config-edit.mts';
import { configLiteral, LiteralReader, rootEntry } from './config-literal.mts';
import { isFile } from './files.mts';
import { PROJECT_MARKER } from './project.mts';
import { CliError } from './registry.mts';

/** The apps of the config text: section `apps`, or `DEFAULT_APPS` when the config has none. */
export function configApps(text: string): Record<string, Record<string, unknown>> {
  const apps = configLiteral(text, 'apps');
  if (apps === undefined) return DEFAULT_APPS as Record<string, Record<string, unknown>>;
  if (typeof apps !== 'object' || apps === null || Array.isArray(apps)) throw new CliError('launchwright.config.ts: apps must be an object literal');
  return apps as Record<string, Record<string, unknown>>;
}

/** The apps of the project at `root`. A folder with no config file has `DEFAULT_APPS`. */
export async function readProjectApps(root: string): Promise<Record<string, Record<string, unknown>>> {
  const config = join(root, PROJECT_MARKER);
  return (await isFile(config)) ? configApps(await readFile(config, 'utf8')) : (DEFAULT_APPS as Record<string, Record<string, unknown>>);
}

/**
 * Adds `name: <entry>` to section `apps`. A config with no section `apps` first gets one with the
 * default apps `defaults`, so the apps it had keep their place.
 */
export function addConfigApp(text: string, name: string, entry: string, defaults?: string[]): string {
  let out = text;
  if (rootEntry(out, 'apps') === undefined) out = insertEntry(out, rootObject(out), 'apps', defaultAppsText(defaults));
  const open = objectAt(out, rootEntry(out, 'apps') as Entry, 'apps');
  if (entries(out, open).entries.some((e) => e.key === name)) throw new CliError(`launchwright.config.ts: apps.${name} exists already`);
  return insertEntry(out, open, name, entry);
}

/** The text of the default apps of design 2.9.1, as `lw new` and `lw upgrade` write them. */
export function defaultAppsText(names: string[] = Object.keys(DEFAULT_APPS)): string {
  const lines = names.map((n) => `${keyText(n)}: ${appEntryText(DEFAULT_APPS[n] as Record<string, unknown>)}`);
  if (lines.length === 0) return '{}';
  return `{\n${lines.map((l) => `    ${l},`).join('\n')}\n  }`;
}

/** One app entry as a one-line object literal. */
export function appEntryText(app: Record<string, unknown>): string {
  const parts = Object.entries(app).map(([k, v]) => `${k}: ${typeof v === 'string' ? quoted(v) : JSON.stringify(v)}`);
  return `{ ${parts.join(', ')} }`;
}

/**
 * Adds `module` to `apps.<app>.modules`. An app with no `modules` list, or a config with no
 * section `apps`, keeps its text: the default list holds every module of `modules` with a package
 * for the runtime, and a written list would drop the others.
 */
export function addAppModule(text: string, app: string, module: string): string {
  const apps = configApps(text);
  const own = apps[app];
  if (own === undefined) throw new CliError(`launchwright.config.ts has no app ${app}; apps: ${Object.keys(apps).join(', ')}`);
  if (own.modules === undefined) return text;
  const appEntry = entries(text, objectAt(text, rootEntry(text, 'apps') as Entry, 'apps')).entries.find((e) => e.key === app) as Entry;
  const open = objectAt(text, appEntry, `apps.${app}`);
  const list = entries(text, open).entries.find((e) => e.key === 'modules') as Entry;
  const current = new LiteralReader(text, list.valueStart, `apps.${app}.modules`).value();
  if (!Array.isArray(current)) throw new CliError(`launchwright.config.ts: apps.${app}.modules must be a list`);
  if (current.includes(module)) return text;
  const bracket = text.indexOf('[', list.valueStart);
  const close = matching(text, bracket);
  const body = text.slice(bracket + 1, close).trimEnd();
  const glue = current.length === 0 ? '' : body.endsWith(',') ? ' ' : ', ';
  return `${text.slice(0, bracket + 1)}${body}${glue}${quoted(module)}${text.slice(close)}`;
}
