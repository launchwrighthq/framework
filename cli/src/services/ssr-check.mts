// The SSR rules of `lw check`: each file that a page or the root of a server-rendered web app
// imports, followed through relative and project imports. It reads the config as a literal and
// runs no project code.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_APPS, resolveSsr, type SsrInput } from '@launchwrighthq/kernel';
import type { ProjectFinding } from '../commands/check.mts';
import { configApps } from '../config-apps.mts';
import { isDir, isFile, walkFiles } from '../files.mts';
import { PROJECT_MARKER } from '../project.mts';
import { readProjectFiles, type ProjectFiles } from './domains/project-files.mts';
import { tsResolver } from './domains/resolve-ts.mts';
import { tsImports } from './imports.mts';
import { ssrHits } from './ssr-rules.mts';

/** A finding that a `lw-allow` comment turns off. `lw check` prints each one. */
export interface SsrAllowance {
  file: string;
  line: number;
  rule: string;
  reason: string;
}

const TS_CODE = /\.(?:mts|cts|ts|tsx|mjs|cjs|js|jsx)$/;
const DECLARATION = /\.d\.[mc]?ts$/;
const ALLOW = /lw-allow\s+(ssr\.[a-z-]+)\s*:\s*(.*?)\s*(?:\*\/.*)?$/;

/** True when an `ssr` value of the config literal turns rendering on. No key means on. */
function ssrOn(value: unknown): boolean {
  const known = value === undefined || typeof value === 'boolean' || (typeof value === 'object' && value !== null && !Array.isArray(value));
  return known && resolveSsr(value as SsrInput | undefined).enabled;
}

/** True when a web app of the config literal renders on the server, for the app or for its Mini App. */
function rendersOnServer(app: Record<string, unknown>): boolean {
  if (app.runtime !== 'web') return false;
  const mini = app.miniApp;
  const miniSsr = typeof mini === 'object' && mini !== null && 'ssr' in mini ? (mini as { ssr: unknown }).ssr : app.ssr;
  return ssrOn(app.ssr) || ((mini === true || (typeof mini === 'object' && mini !== null)) && ssrOn(miniSsr));
}

/** The folder of each web app that renders on the server, relative to the project root. */
async function ssrAppDirs(root: string): Promise<string[]> {
  const config = join(root, PROJECT_MARKER);
  const apps = (await isFile(config)) ? configApps(await readFile(config, 'utf8')) : (DEFAULT_APPS as Record<string, Record<string, unknown>>);
  return Object.entries(apps)
    .filter(([, app]) => rendersOnServer(app))
    .map(([name, app]) => (typeof app.path === 'string' ? app.path.replace(/^\.\//, '').replace(/\/+$/, '') : `apps/${name}`));
}

/** The project files with the files of each app folder that sits outside `apps/` and `packages/`. */
async function filesWith(root: string, files: ProjectFiles, dirs: string[]): Promise<Set<string>> {
  const all = new Set(files.all);
  for (const dir of dirs.filter((d) => !files.hosts.some((h) => d === h || d.startsWith(`${h}/`)))) {
    if (!(await isDir(join(root, dir)))) continue;
    for (const f of await walkFiles(join(root, dir))) all.add(`${dir}/${f}`);
  }
  return all;
}

/** The pages and the root of each app folder: each `.page.tsx` below `<app>/src/pages`, and `<app>/src/root.tsx`. */
function seedsOf(all: Set<string>, dirs: string[]): string[] {
  return [...all].filter((f) => dirs.some((d) => (f.startsWith(`${d}/src/pages/`) && f.endsWith('.page.tsx')) || f === `${d}/src/root.tsx`)).sort();
}

/** The reason of the `lw-allow <rule>` comment on line `line` (from 1) or on the line above, or undefined. */
function allowReason(lines: string[], line: number, rule: string): string | undefined {
  for (const text of [lines[line - 1], lines[line - 2]]) {
    const m = text === undefined ? null : ALLOW.exec(text);
    if (m !== null && m[1] === rule && (m[2] ?? '') !== '') return m[2];
  }
  return undefined;
}

/**
 * The findings of rules `ssr.module-state` and `ssr.browser-global` in each file that a page or
 * the root of a server-rendered web app imports, and the findings that an `lw-allow` comment
 * turns into allowances. A web app with `ssr: false` and no Mini App is not checked.
 */
export async function checkSsrRules(root: string): Promise<{ findings: ProjectFinding[]; allowances: SsrAllowance[] }> {
  const findings: ProjectFinding[] = [];
  const allowances: SsrAllowance[] = [];
  const dirs = await ssrAppDirs(root);
  if (dirs.length === 0) return { findings, allowances };
  const files = await readProjectFiles(root);
  const all = await filesWith(root, files, dirs);
  const resolve = await tsResolver(root, { ...files, all });
  const queue = seedsOf(all, dirs);
  const seen = new Set(queue);
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    const text = await readFile(join(root, file), 'utf8');
    const lines = text.split(/\r?\n/);
    for (const hit of ssrHits(file, text)) {
      const reason = allowReason(lines, hit.line, hit.rule);
      if (reason !== undefined) allowances.push({ file, line: hit.line, rule: hit.rule, reason });
      else findings.push({ file, rule: hit.rule, message: `line ${hit.line}: ${hit.message}` });
    }
    for (const spec of tsImports(file, text)) {
      const target = resolve(file, spec);
      if (target === undefined || seen.has(target) || !all.has(target) || !TS_CODE.test(target) || DECLARATION.test(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  return { findings, allowances };
}

/** One printed line of an allowance. */
export function allowanceLine(a: SsrAllowance): string {
  return `${a.file}:${a.line} ${a.rule} allowed: ${a.reason}`;
}
