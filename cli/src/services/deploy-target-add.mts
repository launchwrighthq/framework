// Gives a new app its own deploy target in `deploy/targets.toml`: a copy of the first target of
// another app, with `app` set to the new app.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, stringify } from 'smol-toml';
import { isFile } from '../files.mts';
import { CliError } from '../registry.mts';

const TARGETS_FILE = 'deploy/targets.toml';

/** The keys of a target that name its apps and processes. The copy leaves them out. */
const APP_KEYS = new Set(['app', 'apps', 'processes', 'scale', 'requiredKeys']);

type Table = Record<string, unknown>;

/** A line `default = "<name>"` after the `project` line, so `lw deploy` still picks the old target. */
function withDefault(text: string, name: string): string {
  const line = `default = ${JSON.stringify(name)}`;
  const project = /^project\s*=.*$/m.exec(text);
  if (project === null) return `${line}\n${text}`;
  const at = project.index + project[0].length;
  return `${text.slice(0, at)}\n${line}${text.slice(at)}`;
}

/**
 * Appends the target `app` to `deploy/targets.toml` of `root`: the driver, nodes and other keys of
 * the first target, with `app = "<app>"`. A file with one target and no `default` gets that target
 * as `default`. No file, no target, or a target of that name already: nothing changes.
 */
export async function addAppTarget(root: string, app: string, out: (line: string) => void): Promise<void> {
  const file = join(root, TARGETS_FILE);
  if (!(await isFile(file))) return;
  const text = await readFile(file, 'utf8');
  let parsed: Table;
  try {
    parsed = parse(text) as Table;
  } catch (cause) {
    throw new CliError(`${TARGETS_FILE} is not valid TOML`, { cause, exitCode: 1 });
  }
  const targets = (parsed.targets ?? {}) as Record<string, Table>;
  const names = Object.keys(targets);
  const first = names[0];
  if (first === undefined || app in targets) return;
  const copy = Object.fromEntries(Object.entries(targets[first] as Table).filter(([k]) => !APP_KEYS.has(k)));
  const block = stringify({ targets: { [app]: { ...copy, app } } });
  const base = names.length === 1 && parsed.default === undefined ? withDefault(text, first) : text;
  await writeFile(file, `${base.trimEnd()}\n\n${block.trim()}\n`);
  out(`added    target ${app} to ${TARGETS_FILE} (a copy of target ${first}); add it to the targets of each environment in deploy/environments.toml that runs it`);
}
