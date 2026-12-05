// The rule `modules.requires` of `lw check`: a listed module whose manifest
// requires a module that the project does not list. The app closure skips such a module, so the
// rule names it. Each finding is a warning and keeps exit code 0.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectFinding } from '../commands/check.mts';
import { CORE_MODULES } from '../catalogue.mts';
import { configModules } from '../config-edit.mts';
import { appPackages } from '../loader.mts';
import { PROJECT_MARKER } from '../project.mts';

function message(module: string, missing: string[]): string {
  const them = missing.length === 1 ? 'it' : 'them';
  const adds = missing.map((m) => `lw add ${m}`);
  const need = adds.length === 1 ? adds[0] : `${adds.slice(0, -1).join(', ')} and ${adds.at(-1)}`;
  return `module ${module} requires ${missing.join(', ')}, which the project does not list; apps that use ${them} need ${need}`;
}

/** One warning per listed module that requires a module the project does not list. */
export async function checkModuleRequires(root: string): Promise<ProjectFinding[]> {
  const listed = configModules(await readFile(join(root, PROJECT_MARKER), 'utf8'));
  const requires = (await appPackages()).requires ?? (() => []);
  const known = new Set([...CORE_MODULES, ...listed]);
  return listed.flatMap((module) => {
    const missing = requires(module).filter((r) => !known.has(r));
    return missing.length === 0 ? [] : [{ file: PROJECT_MARKER, rule: 'modules.requires', level: 'warning' as const, message: message(module, missing) }];
  });
}
