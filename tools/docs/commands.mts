// Lists the lw commands of the CLI and groups them by module.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse } from 'smol-toml';
import type { CommandSpec } from '../../cli/src/registry.mts';
import type { ModuleSource } from './sources.mts';

export interface CommandGroup {
  module: string | null;
  commands: { name: string; summary: string }[];
}

function specName(manifestCommand: string): string {
  return manifestCommand.startsWith('lw-') ? manifestCommand : manifestCommand.replace(/^lw /, '');
}

function displayName(name: string): string {
  return name.startsWith('lw-') ? name : `lw ${name}`;
}

/** The keys of `[project.scripts]` in `modules/<module>/py/pyproject.toml`; none when the file is absent. */
export function pythonScripts(root: string, module: string): string[] {
  const file = join(root, 'modules', module, 'py', 'pyproject.toml');
  if (!existsSync(file)) return [];
  try {
    const project = (parse(readFileSync(file, 'utf8')).project ?? {}) as { scripts?: Record<string, unknown> };
    return Object.keys(project.scripts ?? {});
  } catch (cause) {
    throw new LaunchwrightError('docs.commands', `docs.commands: cannot read ${file}`, { cause });
  }
}

/** `scripts` maps a module name to its Python console scripts (see `pythonScripts`). */
export function cliCommands(
  modules: ModuleSource[],
  specs: CommandSpec[],
  scripts: Record<string, string[]> = {},
): { groups: CommandGroup[]; errors: string[] } {
  const byName = new Map(specs.filter((s) => s.hidden !== true).map((s) => [s.name, s]));
  const claimed = new Set<string>();
  const errors: string[] = [];
  const groups: CommandGroup[] = [];
  for (const mod of modules) {
    const commands: CommandGroup['commands'] = [];
    for (const command of mod.commands) {
      const full = specName(command);
      const found = byName.get(full) ?? byName.get(full.split(' ')[0] as string);
      const script = full.split(' ')[0] as string;
      if (found === undefined && script.startsWith('lw-') && (scripts[mod.name] ?? []).includes(script)) {
        commands.push({ name: command, summary: `Python command of launchwright-${mod.name}` });
        // `lw <word>` runs the script `lw-<word>` through uv, so it belongs to the same module.
        const passthrough = byName.get(script.slice('lw-'.length));
        if (passthrough !== undefined && !claimed.has(passthrough.name)) {
          claimed.add(passthrough.name);
          commands.push({ name: displayName(passthrough.name), summary: passthrough.summary });
        }
        continue;
      }
      if (found === undefined) {
        errors.push(`${mod.name}: module.toml lists \`${command}\`, which the CLI does not register`);
        continue;
      }
      claimed.add(found.name);
      commands.push({ name: command, summary: found.summary });
    }
    if (commands.length > 0) groups.push({ module: mod.name, commands });
  }
  const core = specs.filter((s) => s.hidden !== true && !claimed.has(s.name)).map((s) => ({ name: displayName(s.name), summary: s.summary }));
  if (core.length > 0) groups.unshift({ module: null, commands: core });
  return { groups, errors };
}

export async function loadCommandSpecs(root: string): Promise<CommandSpec[]> {
  const { commandSpecs } = await import('../../cli/src/main.mts');
  const cwd = join(root, 'playground');
  return commandSpecs({ cwd, home: homedir(), frameworkRoot: root });
}
