// The package folders of a project workspace: the root, the npm `workspaces`, the pnpm `packages`
// and the uv workspace `members`. A pattern holds literal names, `*` and `**`; `!` excludes.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readTextOrNullSync } from '@launchwrighthq/kernel/fs';
import { parse } from 'smol-toml';

const SKIP = new Set(['node_modules', '.git']);

function npmPatterns(root: string): string[] {
  const text = readTextOrNullSync(join(root, 'package.json'));
  if (text === null) return [];
  let pkg: { workspaces?: unknown };
  try {
    pkg = JSON.parse(text) as { workspaces?: unknown };
  } catch (cause) {
    throw new LaunchwrightError('release.workspace', `${join(root, 'package.json')} is not valid JSON`, { cause, context: { file: 'package.json' } });
  }
  const list = Array.isArray(pkg.workspaces) ? pkg.workspaces : (pkg.workspaces as { packages?: unknown } | undefined)?.packages;
  return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [];
}

/** The `packages:` list of `pnpm-workspace.yaml`: one `- <pattern>` line per entry. */
function pnpmPatterns(root: string): string[] {
  const text = readTextOrNullSync(join(root, 'pnpm-workspace.yaml'));
  if (text === null) return [];
  const out: string[] = [];
  let inPackages = false;
  for (const line of text.split('\n')) {
    if (/^packages:\s*$/.test(line)) inPackages = true;
    else if (/^\S/.test(line)) inPackages = false;
    else if (inPackages) {
      const item = /^\s+-\s+['"]?([^'"#]+?)['"]?\s*(#.*)?$/.exec(line);
      if (item?.[1]) out.push(item[1]);
    }
  }
  return out;
}

function uvPatterns(root: string): string[] {
  const text = readTextOrNullSync(join(root, 'pyproject.toml'));
  if (text === null) return [];
  let data: { tool?: { uv?: { workspace?: { members?: unknown; exclude?: unknown } } } };
  try {
    data = parse(text) as typeof data;
  } catch (cause) {
    throw new LaunchwrightError('release.workspace', `${join(root, 'pyproject.toml')} is not valid TOML`, { cause, context: { file: 'pyproject.toml' } });
  }
  const ws = data.tool?.uv?.workspace;
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : []);
  return [...strings(ws?.members), ...strings(ws?.exclude).map((p) => `!${p}`)];
}

/** The workspace patterns of the project at `root`, in file order: npm, pnpm, then uv. */
export function workspacePatterns(root: string): string[] {
  return [...npmPatterns(root), ...pnpmPatterns(root), ...uvPatterns(root)];
}

function subdirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !SKIP.has(e.name) && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
}

function segmentMatch(pattern: string, name: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*').replaceAll('?', '[^/]')}$`);
  return re.test(name);
}

/** The folders under `root` that `pattern` names, relative to `root`. */
function expand(root: string, segments: string[], at: string): string[] {
  if (segments.length === 0) return [at];
  const [head, ...rest] = segments as [string, ...string[]];
  const dir = at === '' ? root : join(root, at);
  const child = (name: string): string => (at === '' ? name : `${at}/${name}`);
  if (head === '**') return [...expand(root, rest, at), ...subdirs(dir).flatMap((name) => expand(root, segments, child(name)))];
  if (!/[*?]/.test(head)) return existsSync(join(dir, head)) ? expand(root, rest, child(head)) : [];
  return subdirs(dir)
    .filter((name) => segmentMatch(head, name))
    .flatMap((name) => expand(root, rest, child(name)));
}

/**
 * The package folders of the workspace, relative to `root` and sorted, with `''` for the root.
 * `patterns` replaces the patterns that the workspace files name.
 */
export function workspaceDirs(root: string, patterns: string[] = workspacePatterns(root)): string[] {
  const include = new Set<string>(['']);
  const exclude = new Set<string>();
  for (const raw of patterns) {
    const negative = raw.startsWith('!');
    const clean = (negative ? raw.slice(1) : raw).replace(/^\.\//, '').replace(/\/+$/, '');
    if (clean === '' || clean === '.') continue;
    for (const dir of expand(root, clean.split('/'), '')) (negative ? exclude : include).add(dir);
  }
  return [...include].filter((d) => !exclude.has(d)).sort();
}
