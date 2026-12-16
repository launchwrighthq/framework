#!/usr/bin/env node
// `pnpm lw-docs <command>`: the entry of the docs site tools.
import { relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { loadCommandSpecs } from './commands.mts';
import { readGuidePages } from './frontmatter.mts';
import { componentFiles, loadKitCatalogues } from './components.mts';
import { exampleEntries, exampleFiles, exampleImages } from './examples.mts';
import { generate, writeOrCheck, writeOrCheckFile } from './generate.mts';
import { changedSince, headCommit, trackedFiles } from './git.mts';
import { runPreview } from './preview.mts';
import { syncReadme } from './readme-modules.mts';
import { formatStale, markPage, staleReport } from './stale.mts';
import { siteNav } from './site-nav.mts';
import { listModules } from './sources.mts';
import { runVitepress } from './vitepress.mts';

export type DocsCommand = 'dev' | 'build' | 'preview' | 'gen' | 'stale' | 'mark';

export interface DocsArgs {
  command: DocsCommand;
  check: boolean;
  strict: boolean;
  json: boolean;
  pages: string[];
}

const COMMANDS: readonly DocsCommand[] = ['dev', 'build', 'preview', 'gen', 'stale', 'mark'];
const USAGE = [
  'usage: pnpm lw-docs <command> [flags]',
  '  dev | build | preview',
  '  gen [--check]',
  '  stale [--json] [--strict]',
  '  mark <page...>',
].join('\n');

function usageError(reason: string): LaunchwrightError {
  return new LaunchwrightError('docs.args', `docs.args: ${reason}\n${USAGE}`);
}

export function parseDocsArgs(argv: string[]): DocsArgs {
  const [command, ...rest] = argv;
  if (!COMMANDS.includes(command as DocsCommand)) throw usageError(`unknown command: ${command ?? '(none)'}`);
  const args: DocsArgs = { command: command as DocsCommand, check: false, strict: false, json: false, pages: [] };
  for (const arg of rest) {
    if (arg === '--check') args.check = true;
    else if (arg === '--strict') args.strict = true;
    else if (arg === '--json') args.json = true;
    else if (arg.startsWith('-')) throw usageError(`unknown flag: ${arg}`);
    else args.pages.push(arg);
  }
  return args;
}

export async function referenceInputs(root: string, outDir: string): Promise<Parameters<typeof generate>[0]> {
  return { root, outDir, specs: await loadCommandSpecs(root), guides: readGuidePages(root, trackedFiles(root)) };
}

/** Writes or checks the files of one generated folder under the site. Gives the paths that differ, under the site. */
function genFolder(siteDir: string, folder: string, files: ReadonlyMap<string, string | Uint8Array>, check: boolean): string[] {
  return writeOrCheck(files, resolve(siteDir, folder), check).changed.map((path) => `${folder}/${path}`);
}

/**
 * Writes or checks the component pages, the example pages, the example screenshots and the top
 * navigation. Gives the paths that differ, under the site.
 */
async function genSite(root: string, siteDir: string, check: boolean): Promise<string[]> {
  const catalogues = await loadKitCatalogues(root, resolve(root, 'playground'));
  const examples = await exampleEntries();
  const images = exampleImages(examples);
  const changed = [
    ...genFolder(siteDir, 'components', componentFiles(catalogues), check),
    ...genFolder(siteDir, 'examples', exampleFiles(examples, new Set(images.keys())), check),
    ...genFolder(siteDir, 'public/examples', images, check),
  ];
  const nav = `${JSON.stringify(siteNav(examples), null, 2)}\n`;
  return writeOrCheckFile(resolve(siteDir, '.vitepress/nav.json'), nav, check) ? [...changed, '.vitepress/nav.json'] : changed;
}

async function runGen(args: DocsArgs, siteDir: string): Promise<number> {
  const root = resolve(siteDir, '../..');
  const outDir = resolve(siteDir, 'reference');
  const { files, errors } = await generate(await referenceInputs(root, outDir));
  if (errors.length > 0) {
    for (const error of errors) process.stderr.write(`docs: ${error}\n`);
    return 1;
  }
  const { changed } = writeOrCheck(files, outDir, args.check);
  const site = await genSite(root, siteDir, args.check);
  const readme = await syncReadme(root, args.check);
  if (!args.check) return 0;
  for (const path of [...changed, ...site, ...readme]) process.stderr.write(`docs: ${path} differs. Run pnpm lw-docs gen.\n`);
  return changed.length + site.length + readme.length > 0 ? 1 : 0;
}

function runStale(args: DocsArgs, siteDir: string): number {
  const root = resolve(siteDir, '../..');
  const report = staleReport(root, trackedFiles(root), listModules(root), changedSince(root));
  const lines = args.json ? [JSON.stringify(report, null, 2)] : formatStale(report);
  if (lines.length > 0) process.stdout.write(`${lines.join('\n')}\n`);
  const found = report.stale.length + report.uncovered.length + report.unmarked.length > 0;
  return args.strict && found ? 1 : 0;
}

function runMark(args: DocsArgs, siteDir: string): number {
  const root = resolve(siteDir, '../..');
  if (args.pages.length === 0) throw usageError('mark needs a page');
  const files = trackedFiles(root);
  const commit = headCommit(root);
  for (const page of args.pages) markPage(root, files, relative(root, resolve(root, page)).split('\\').join('/'), commit);
  return 0;
}

// The message, then the message of its cause: a git or file error says what failed below.
export function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.cause === undefined) return error.message;
  return `${error.message}\n  cause: ${messageOf(error.cause)}`;
}

export async function runDocs(args: DocsArgs, siteDir: string): Promise<number> {
  if (args.command === 'gen') return runGen(args, siteDir);
  if (args.command === 'dev' || args.command === 'build') {
    const code = await runGen(args, siteDir);
    if (code !== 0) return code;
    return runVitepress(args.command, siteDir);
  }
  if (args.command === 'preview') return runPreview(siteDir);
  if (args.command === 'stale') return runStale(args, siteDir);
  return runMark(args, siteDir);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(fileURLToPath(import.meta.url), '../../..');
  try {
    process.exitCode = await runDocs(parseDocsArgs(process.argv.slice(2)), resolve(root, 'docs/site'));
  } catch (error) {
    process.stderr.write(`${errorText(error)}\n`);
    process.exitCode = 2;
  }
}
