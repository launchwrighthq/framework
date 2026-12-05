// Resolves a TS import specifier to a project file: relative paths, the `paths` aliases of the
// host tsconfig.json and the subpaths of workspace packages. A package outside the workspace
// resolves to nothing.
import { join, posix } from 'node:path';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { parseJsonFile } from '../../files.mts';
import { CliError } from '../../registry.mts';
import { typescript } from '../imports.mts';
import { hostOf, type ProjectFiles } from './project-files.mts';

export type TsResolve = (from: string, specifier: string) => string | undefined;

const SWAP: Record<string, string[]> = { '.js': ['.ts', '.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'], '.jsx': ['.tsx'] };
const EXTENSIONS = ['.mts', '.ts', '.tsx', '.mjs', '.js', '.jsx', '.cts', '.cjs'];

/** The file that `path` names, as TS resolves it: the path, a swapped or added extension, or an index file. */
function findFile(all: Set<string>, path: string): string {
  if (all.has(path)) return path;
  const ext = posix.extname(path);
  for (const swap of SWAP[ext] ?? []) if (all.has(path.slice(0, -ext.length) + swap)) return path.slice(0, -ext.length) + swap;
  for (const e of EXTENSIONS) if (all.has(path + e)) return path + e;
  for (const e of EXTENSIONS) if (all.has(`${path}/index${e}`)) return `${path}/index${e}`;
  return path;
}

interface WorkspacePackage {
  name: string;
  dir: string;
  exports: unknown;
  main: string | undefined;
}

async function workspacePackages(root: string, files: ProjectFiles): Promise<WorkspacePackage[]> {
  const out: WorkspacePackage[] = [];
  for (const dir of files.hosts) {
    if (!files.all.has(`${dir}/package.json`)) continue;
    const pkg = await parseJsonFile(join(root, dir, 'package.json'));
    if (typeof pkg.name === 'string') out.push({ name: pkg.name, dir, exports: pkg.exports, main: typeof pkg.main === 'string' ? pkg.main : undefined });
  }
  return out.sort((a, b) => b.name.length - a.name.length);
}

/** The string target of an exports value: a path, the first match of a condition object, or the first of a list. */
function conditionTarget(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(conditionTarget).find((v) => v !== undefined);
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  for (const key of ['import', 'default', ...Object.keys(record)]) {
    const target = conditionTarget(record[key]);
    if (target !== undefined) return target;
  }
  return undefined;
}

/** The target of subpath `sub` (`.` or `./x`) in an exports field, with `*` patterns. */
function exportTarget(exportsField: unknown, sub: string): string | undefined {
  if (typeof exportsField === 'string' || Array.isArray(exportsField)) return sub === '.' ? conditionTarget(exportsField) : undefined;
  if (typeof exportsField !== 'object' || exportsField === null) return undefined;
  const map = exportsField as Record<string, unknown>;
  if (!Object.keys(map).some((k) => k.startsWith('.'))) return sub === '.' ? conditionTarget(map) : undefined;
  if (sub in map) return conditionTarget(map[sub]);
  const star = starMatch(Object.keys(map), sub);
  return star === undefined ? undefined : conditionTarget(map[star.key])?.replaceAll('*', star.value);
}

/** The pattern with one `*` that matches `text` with the longest prefix, and the text that `*` stands for. */
function starMatch(patterns: string[], text: string): { key: string; value: string } | undefined {
  let best: { key: string; value: string } | undefined;
  for (const key of patterns) {
    const [pre, post, extra] = key.split('*');
    if (pre === undefined || post === undefined || extra !== undefined) continue;
    if (!text.startsWith(pre) || !text.endsWith(post) || text.length < pre.length + post.length) continue;
    if (best === undefined || pre.length > best.key.indexOf('*')) best = { key, value: text.slice(pre.length, text.length - post.length) };
  }
  return best;
}

function resolvePackage(packages: WorkspacePackage[], all: Set<string>, specifier: string): string | undefined {
  const pkg = packages.find((p) => specifier === p.name || specifier.startsWith(`${p.name}/`));
  if (pkg === undefined) return undefined;
  const sub = specifier === pkg.name ? '.' : `.${specifier.slice(pkg.name.length)}`;
  if (pkg.exports !== undefined) {
    const target = exportTarget(pkg.exports, sub);
    return target === undefined ? undefined : findFile(all, posix.normalize(`${pkg.dir}/${target}`));
  }
  if (sub === '.') return findFile(all, posix.normalize(`${pkg.dir}/${pkg.main ?? 'src/index'}`));
  const plain = findFile(all, posix.normalize(`${pkg.dir}/${sub}`));
  return all.has(plain) ? plain : findFile(all, posix.normalize(`${pkg.dir}/src/${sub}`));
}

interface PathAliases {
  /** The folder that the alias targets are relative to, project-relative. */
  base: string;
  paths: Record<string, string[]>;
}

/** The `paths` aliases of a tsconfig file and the files it extends with a relative path. */
async function readAliases(root: string, file: string): Promise<PathAliases | undefined> {
  const text = await readTextOrNull(join(root, file));
  if (text === null) return undefined;
  const parsed = typescript().parseConfigFileTextToJson(file, text);
  if (parsed.error !== undefined) throw new CliError(`${file} is not valid JSON: ${typescript().flattenDiagnosticMessageText(parsed.error.messageText, ' ')}`, { exitCode: 1 });
  const config = (parsed.config ?? {}) as { extends?: unknown; compilerOptions?: { baseUrl?: unknown; paths?: unknown } };
  const dir = posix.dirname(file);
  const parentFile = typeof config.extends === 'string' && config.extends.startsWith('.') ? posix.normalize(posix.join(dir, config.extends.endsWith('.json') ? config.extends : `${config.extends}.json`)) : undefined;
  const parent = parentFile === undefined ? undefined : await readAliases(root, parentFile);
  const options = config.compilerOptions ?? {};
  const baseUrl = typeof options.baseUrl === 'string' ? posix.normalize(posix.join(dir, options.baseUrl)) : undefined;
  if (typeof options.paths === 'object' && options.paths !== null) return { base: baseUrl ?? dir, paths: options.paths as Record<string, string[]> };
  if (parent === undefined) return undefined;
  return { base: baseUrl ?? parent.base, paths: parent.paths };
}

function resolveAlias(aliases: PathAliases, all: Set<string>, specifier: string): string | undefined {
  const keys = Object.keys(aliases.paths);
  let targets: string[] | undefined;
  if (keys.includes(specifier) && !specifier.includes('*')) targets = aliases.paths[specifier];
  else {
    const star = starMatch(keys, specifier);
    targets = star === undefined ? undefined : aliases.paths[star.key]?.map((t) => t.replaceAll('*', star.value));
  }
  if (targets === undefined || targets.length === 0) return undefined;
  const found = targets.map((t) => findFile(all, posix.normalize(posix.join(aliases.base, t))));
  return found.find((f) => all.has(f)) ?? found[0];
}

/** The TS resolver of a project. It reads each package.json and tsconfig.json once. */
export async function tsResolver(root: string, files: ProjectFiles): Promise<TsResolve> {
  const packages = await workspacePackages(root, files);
  const aliases = new Map<string, PathAliases | undefined>();
  for (const host of files.hosts) aliases.set(host, await readAliases(root, `${host}/tsconfig.json`));
  return (from, specifier) => {
    if (specifier === '.' || specifier === '..' || specifier.startsWith('./') || specifier.startsWith('../')) {
      const path = posix.normalize(posix.join(posix.dirname(from), specifier));
      return path.startsWith('../') ? undefined : findFile(files.all, path);
    }
    const hostAliases = aliases.get(hostOf(from) ?? '');
    const aliased = hostAliases === undefined ? undefined : resolveAlias(hostAliases, files.all, specifier);
    return aliased ?? resolvePackage(packages, files.all, specifier);
  };
}
