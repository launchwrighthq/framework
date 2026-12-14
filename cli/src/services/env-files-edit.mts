// Adds an env.toml file to `env.files` of `launchwright.config.ts`, as text, with no code run.
import { entries, type Entry, insertEntry, matching, objectAt, quoted, rootObject } from '../config-edit.mts';
import { LiteralReader, rootEntry } from '../config-literal.mts';
import { CliError } from '../registry.mts';

/** The default of `env.files`: the project file only. */
const DEFAULT_FILES = ['env.toml'];

/** The `{` of `modules.env` when it is an object literal, else of a top-level `env` entry, else undefined. */
function envObject(text: string): number | undefined {
  const modules = rootEntry(text, 'modules');
  const inModules = modules === undefined ? undefined : entries(text, objectAt(text, modules, 'modules')).entries.find((e) => e.key === 'env');
  const entry = inModules ?? rootEntry(text, 'env');
  return entry === undefined ? undefined : objectAt(text, entry, 'env');
}

/** `file` in front of the list at `entry`, unless the list holds it. */
function prependToList(text: string, entry: Entry, file: string): string {
  const current = new LiteralReader(text, entry.valueStart, 'env.files').value();
  if (!Array.isArray(current)) throw new CliError('launchwright.config.ts: env.files must be a list of strings');
  if (current.includes(file)) return text;
  const bracket = text.indexOf('[', entry.valueStart);
  const close = matching(text, bracket);
  const body = text.slice(bracket + 1, close).trim();
  return `${text.slice(0, bracket + 1)}${quoted(file)}${body === '' ? '' : `, ${body}`}${text.slice(close)}`;
}

/**
 * The config text with `file` in `env.files`, before the files it lists, so the project
 * `env.toml` still comes last. A config without `env.files` gets `[file, 'env.toml']`, in
 * `modules.env` when the project lists the env module, else in a top-level `env` entry.
 */
export function addEnvFile(text: string, file: string): string {
  const open = envObject(text);
  const listText = `[${[file, ...DEFAULT_FILES].map(quoted).join(', ')}]`;
  if (open === undefined) return insertEntry(text, rootObject(text), 'env', `{ files: ${listText} }`);
  const files = entries(text, open).entries.find((e) => e.key === 'files');
  return files === undefined ? insertEntry(text, open, 'files', listText) : prependToList(text, files, file);
}

/** The files of `env.files` in the config text, or the default when the config sets none. */
export function envFilesOf(text: string): string[] {
  const open = envObject(text);
  const files = open === undefined ? undefined : entries(text, open).entries.find((e) => e.key === 'files');
  if (files === undefined) return [...DEFAULT_FILES];
  const value = new LiteralReader(text, files.valueStart, 'env.files').value();
  if (!Array.isArray(value) || !value.every((f) => typeof f === 'string')) throw new CliError('launchwright.config.ts: env.files must be a list of strings');
  return value;
}
