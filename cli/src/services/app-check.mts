// The app rules of `lw check`: an app names a module that `modules`
// does not hold, two apps share a path, a path is missing, or a Python app is not a member of the
// uv workspace, or `contracts/apps.json` differs from the apps. It reads the config as text and
// runs no project code.
import { readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { APPS_CONTRACT_FILE, type AppsSource, checkApps, LaunchwrightError, type ResolvedApp, resolveApps } from '@launchwrighthq/kernel';
import { appsContractDrift } from './apps-contract.mts';
import { parse } from 'smol-toml';
import type { ProjectFinding } from '../commands/check.mts';
import { configApps } from '../config-apps.mts';
import { configLiteral } from '../config-literal.mts';
import { configModules } from '../config-edit.mts';
import { isDir, isFile } from '../files.mts';
import { appPackages } from '../loader.mts';
import { PROJECT_MARKER } from '../project.mts';
import { CliError } from '../registry.mts';

/** The folder of the nearest `pyproject.toml` with `[tool.uv.workspace]`, from `root` up, and its member globs. */
async function uvWorkspace(root: string): Promise<{ dir: string; members: string[] } | null> {
  for (let dir = root; ; dir = dirname(dir)) {
    const file = join(dir, 'pyproject.toml');
    if (await isFile(file)) {
      let data: { tool?: { uv?: { workspace?: { members?: unknown } } } };
      try {
        data = parse(await readFile(file, 'utf8')) as typeof data;
      } catch (cause) {
        throw new CliError(`${file} is not valid TOML`, { cause, exitCode: 1 });
      }
      const members = data.tool?.uv?.workspace?.members;
      if (Array.isArray(members)) return { dir, members: members.filter((m): m is string => typeof m === 'string') };
    }
    if (dirname(dir) === dir) return null;
  }
}

/** True when the glob `pattern` (`*` stands for one folder name) matches `path`. */
export function memberMatches(pattern: string, path: string): boolean {
  const re = new RegExp(`^${pattern.replace(/\/+$/, '').split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`);
  return re.test(path);
}

/**
 * The finding `apps.contract.stale` when `contracts/apps.json` differs from the resolved apps. A
 * section that `resolveApps` refuses, such as an unknown runtime, gives an `apps.config` finding.
 */
async function contractFindings(root: string, source: AppsSource): Promise<ProjectFinding[]> {
  let apps: ResolvedApp[];
  try {
    apps = resolveApps(source, await appPackages());
  } catch (cause) {
    if (!(cause instanceof LaunchwrightError) || cause.code !== 'kernel.apps.invalid') throw cause;
    return [{ file: PROJECT_MARKER, rule: 'apps.config', message: cause.message }];
  }
  const drift = await appsContractDrift(root, apps);
  return drift === undefined ? [] : [{ file: APPS_CONTRACT_FILE, rule: 'apps.contract.stale', message: `${drift}; run lw apps contract` }];
}

/** The modules and apps of the config text, as `resolveApps` takes them. */
export function appsSource(text: string): { modules: Record<string, unknown>; apps: AppsSource['apps'] } {
  return { modules: Object.fromEntries(configModules(text).map((m) => [m, {}])), apps: configApps(text) as never };
}

/** The findings of section `apps`. A config with no `apps` section gets the config rules only. */
export async function checkProjectApps(root: string): Promise<ProjectFinding[]> {
  const text = await readFile(join(root, PROJECT_MARKER), 'utf8');
  const declared = configLiteral(text, 'apps') !== undefined;
  const source = appsSource(text);
  const apps = configApps(text);
  const findings: ProjectFinding[] = checkApps(source).map((f) => ({ file: PROJECT_MARKER, rule: 'apps.config', message: `${f.key}: ${f.message}` }));
  if (!declared) return findings;
  if (findings.length === 0) findings.push(...(await contractFindings(root, source)));
  const workspace = await uvWorkspace(root);
  for (const [name, app] of Object.entries(apps)) {
    const path = typeof app.path === 'string' ? app.path : `apps/${name}`;
    if (!(await isDir(join(root, path)))) {
      findings.push({ file: PROJECT_MARKER, rule: 'apps.path', message: `apps.${name}: the folder ${path} is missing; create it or run lw add app ${name}` });
      continue;
    }
    if (app.runtime !== 'python') continue;
    const member = workspace === null ? null : relative(workspace.dir, join(root, path));
    if (workspace === null || !workspace.members.some((m) => memberMatches(m, member as string))) {
      findings.push({ file: 'pyproject.toml', rule: 'apps.uv-member', message: `Python app ${name} (${path}) is not a uv workspace member; add "${path}" to [tool.uv.workspace] members` });
    }
  }
  return findings;
}
