// The type check of open `ui` and TS `data` experiments. Each experiment folder joins a temporary
// tsconfig that extends the project's own, so the variants see the product's compiler options.
import { rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { pid } from 'node:process';
import { pathKind } from '@launchwrighthq/kernel/fs';
import type { CheckFailure } from './check-types.mts';
import { experimentDir, LAB_DIR } from './folder.mts';
import type { ExperimentType } from './meta.mts';
import { type ProcessResult, runProcess } from './process.mts';

export type RunTsc = (tsc: string, args: string[], cwd: string) => Promise<ProcessResult>;

export interface TypecheckTarget {
  slug: string;
  type: ExperimentType;
}

const FIX = 'Fix the type errors in the experiment. A picked, shipped or dropped experiment is not type-checked.';
/** `path(line,col): error TSnnnn: message`, as `tsc --pretty false` prints it. */
const ERROR_LINE = /^(.+?)\(\d+,\d+\): error TS\d+: /;
const SHOWN_ERRORS = 5;

/** The project tsconfig for a type: the client's own for `ui`, else the root one. */
async function baseConfig(root: string, type: ExperimentType, client: string): Promise<string | null> {
  const candidates = [...(type === 'ui' ? [join(root, dirname(client), 'tsconfig.json')] : []), join(root, 'tsconfig.json'), join(root, 'tsconfig.base.json')];
  for (const path of candidates) if ((await pathKind(path)) === 'file') return path;
  return null;
}

/** `node_modules/.bin/tsc` in the folder of the config or in a parent up to the project root. */
async function findTsc(root: string, from: string): Promise<string | null> {
  for (let dir = from; ; dir = dirname(dir)) {
    const tsc = join(dir, 'node_modules', '.bin', 'tsc');
    if ((await pathKind(tsc)) === 'file') return tsc;
    if (dir === root || !dir.startsWith(root + sep)) return null;
  }
}

export async function typecheckFailures(root: string, targets: TypecheckTarget[], client: string, runTsc: RunTsc = runProcess): Promise<CheckFailure[]> {
  const groups = new Map<string, string[]>();
  const out: CheckFailure[] = [];
  for (const target of targets) {
    const config = await baseConfig(root, target.type, client);
    if (config === null) {
      out.push({ slug: target.slug, message: 'type check skipped: the project has no tsconfig.json', fix: 'Add tsconfig.json at the project root.' });
      continue;
    }
    groups.set(config, [...(groups.get(config) ?? []), target.slug]);
  }
  for (const [config, slugs] of groups) out.push(...(await checkGroup(root, config, slugs, runTsc)));
  return out;
}

async function checkGroup(root: string, config: string, slugs: string[], runTsc: RunTsc): Promise<CheckFailure[]> {
  const cwd = dirname(config);
  const tsc = await findTsc(root, cwd);
  if (tsc === null) {
    return slugs.map((slug) => ({ slug, message: 'type check skipped: node_modules/.bin/tsc is missing', fix: 'Install typescript in the project (pnpm install), then run the check again.' }));
  }
  const temp = join(cwd, `.lw-lab-check-${pid}.tsconfig.json`);
  const rel = (slug: string): string => relative(cwd, experimentDir(root, slug)).split(sep).join('/');
  const doc = {
    extends: `./${basename(config)}`,
    compilerOptions: { noEmit: true },
    include: slugs.map((slug) => `${rel(slug)}/**/*`),
    exclude: slugs.map((slug) => `${rel(slug)}/runs/**`),
  };
  await writeFile(temp, `${JSON.stringify(doc, null, 2)}\n`);
  try {
    const result = await runTsc(tsc, ['-p', temp, '--noEmit', '--pretty', 'false'], cwd);
    return result.code === 0 ? [] : errorFailures(root, cwd, slugs, `${result.stdout}${result.stderr}`);
  } finally {
    await rm(temp, { force: true });
  }
}

/** One failure per experiment with errors, and one for the errors outside every experiment. */
function errorFailures(root: string, cwd: string, slugs: string[], output: string): CheckFailure[] {
  const bySlug = new Map<string, string[]>();
  for (const line of output.split('\n')) {
    const file = ERROR_LINE.exec(line)?.[1];
    if (file === undefined) continue;
    const path = relative(root, resolve(cwd, file)).split(sep).join('/');
    const parts = path.split('/');
    const slug = parts[0] === LAB_DIR && slugs.includes(parts[1] ?? '') ? (parts[1] as string) : '';
    bySlug.set(slug, [...(bySlug.get(slug) ?? []), `${path}${line.slice(file.length)}`]);
  }
  if (bySlug.size === 0) return [{ slug: '', message: `type check failed: ${output.trim().split('\n').slice(0, SHOWN_ERRORS).join(' | ')}`, fix: FIX }];
  return [...bySlug].map(([slug, lines]) => ({
    slug,
    message: `type check failed: ${lines.slice(0, SHOWN_ERRORS).join(' | ')}${lines.length > SHOWN_ERRORS ? ` | and ${lines.length - SHOWN_ERRORS} more` : ''}`,
    fix: slug === '' ? 'Fix the type errors in the product files that the experiments import.' : FIX,
  }));
}
