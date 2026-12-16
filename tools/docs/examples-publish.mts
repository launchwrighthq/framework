// The example builds of the Pages site, and their deep links. GitHub Pages serves the `404.html` of
// the site root for every missing path, never the `404.html` of a folder. So the root page sends a
// deep link of an example to the example base with the path in session storage, and the example
// document puts the path back before its app starts.
//
//   node --import tsx tools/docs/examples-publish.mts build <dist> [name...]  the examples, into <dist>
//   node --import tsx tools/docs/examples-publish.mts pages [--check]  docs/site/examples/
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type ExampleDocsEntry, exampleBuildList, exampleEntries, exampleFiles, PLAYGROUND } from './examples.mts';
import { writeOrCheck } from './generate.mts';

/** The session storage key of a deep link on its way to the example base. */
export const DEEP_LINK_KEY = 'lw-example-deep-link';
const MARK = 'data-lw-deep-link';

/** The script of the site `404.html`: a path below an example base goes to that base with the path kept. */
export function redirectScript(bases: readonly string[]): string {
  return `<script ${MARK}>(function(){var b=${JSON.stringify(bases)},l=location;for(var i=0;i<b.length;i++){if(l.pathname.indexOf(b[i])===0&&l.pathname!==b[i]){sessionStorage.setItem(${JSON.stringify(DEEP_LINK_KEY)},l.pathname+l.search+l.hash);l.replace(b[i]);return;}}})();</script>`;
}

/** The script of an example document: the kept deep link below `base` becomes the URL again. */
export function restoreScript(base: string): string {
  return `<script ${MARK}>(function(){var k=${JSON.stringify(DEEP_LINK_KEY)},d=sessionStorage.getItem(k);if(d===null)return;sessionStorage.removeItem(k);if(d.indexOf(${JSON.stringify(base)})===0)history.replaceState(null,'',d);})();</script>`;
}

/** `html` with `script` first in its head. A document that holds the same script already stays as it is. */
export function withHeadScript(html: string, script: string): string {
  if (html.includes(script)) return html;
  const head = /<head[^>]*>/i.exec(html);
  if (head === null) throw new LaunchwrightError('docs.examples.head', 'docs.examples.head: the document has no <head> element');
  const at = head.index + head[0].length;
  return `${html.slice(0, at)}${script}${html.slice(at)}`;
}

/** The site `404.html` of a dist folder with no docs build in it, such as a test folder. */
const BARE_404 = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title></head><body><h1>Not found</h1></body></html>\n';

function editFile(file: string, edit: (html: string) => string): void {
  writeFileSync(file, edit(readFileSync(file, 'utf8')));
}

/** `lw example build <name> --out <out>` in the playground, with the CLI of the repository. */
function runExampleBuild(name: string, out: string): void {
  const cli = join(PLAYGROUND, '..', 'cli', 'dist', 'main.mjs');
  const run = spawnSync(process.execPath, [cli, 'example', 'build', name, '--out', out], { cwd: PLAYGROUND, stdio: 'inherit' });
  if (run.status !== 0) throw new LaunchwrightError('docs.examples.build', `docs.examples.build: lw example build ${name} exited with ${run.status ?? run.signal}`, { context: { name } });
}

/** Builds each example of `entries` into `dist`, and adds its deep link scripts to its documents and to the site `404.html`. */
export function buildExamples(entries: readonly ExampleDocsEntry[], dist: string): void {
  const notFound = join(dist, '404.html');
  for (const step of exampleBuildList(entries, dist)) {
    runExampleBuild(step.name, step.out);
    for (const page of ['index.html', '404.html']) editFile(join(step.out, page), (html) => withHeadScript(html, restoreScript(step.base)));
    if (!existsSync(notFound)) writeFileSync(notFound, BARE_404);
    editFile(notFound, (html) => withHeadScript(html, redirectScript([step.base])));
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, arg, ...names] = argv;
  const entries = await exampleEntries();
  if (command === 'build' && arg !== undefined) {
    buildExamples(names.length === 0 ? entries : entries.filter((e) => names.includes(e.name)), resolve(arg));
    return 0;
  }
  if (command === 'pages') {
    const site = fileURLToPath(new URL('../../docs/site/examples/', import.meta.url));
    const check = arg === '--check';
    const { changed } = writeOrCheck(exampleFiles(entries), site, check);
    if (!check) return 0;
    for (const path of changed) process.stderr.write(`docs: examples/${path} differs. Run pnpm lw-docs gen.\n`);
    return changed.length > 0 ? 1 : 0;
  }
  process.stderr.write('usage: examples-publish.mts build <dist> [name...] | pages [--check]\n');
  return 2;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
