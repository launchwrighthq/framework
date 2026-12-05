#!/usr/bin/env node
// Renders a spec Markdown file into its HTML page with the spec renderer of the qa module
// (`@launchwrighthq/qa-adapter/render`). The QA report renders its body with the same renderer.
//   node --import tsx tools/docs/spec2html.mts docs/specs/<name>-design.md
//   node --import tsx tools/docs/spec2html.mts SRC.md DST.html
// The page lands in the source domain's own `dist/`, never beside the Markdown (`distFor`).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DOMAIN_RE, domainOf, posixify, render, SpecError } from '@launchwrighthq/qa-adapter/render';
import { GIT_TIMEOUT_MS } from './git.mts';

export {
  type Domain,
  domainOf,
  PLACEHOLDERS,
  render,
  type RenderResult,
  renderWithTemplate,
  SpecError,
  STATUS_VALUES,
} from '@launchwrighthq/qa-adapter/render';

/**
 * Where the page for `sourceName` goes: the source path with the domain's `dist/` inserted.
 *
 *   docs/specs/<name>-design.md               -> docs/specs/dist/<name>-design.html
 *   docs/superpowers/plans/archive/<name>.md  -> docs/superpowers/plans/dist/archive/<name>.html
 *
 * Any `archive/` is mirrored under `dist/` because the insertion happens at the domain and
 * everything below it is carried along unchanged.
 */
export function distFor(sourceName: string): string {
  domainOf(sourceName); // raises on a source that has no domain, before deriving anything
  return posixify(sourceName)
    .replace(DOMAIN_RE, (whole) => `${whole}dist/`)
    .replace(/\.[^./]*$/, '')
    .concat('.html');
}

/** Whether `dst` sits inside a `dist/`. The renderer writes nowhere else. */
export function insideDist(dst: string): boolean {
  return /(?:^|\/)dist\//.test(posixify(dst));
}

/**
 * Whether git's index already carries `dst`, so a render never clobbers a hand-written page.
 *
 * A spec archived as HTML can sit tracked beside a markdown source of the same stem, each
 * pointing at the other, and rendering there would overwrite a page nobody generated.
 * `git ls-files --error-unmatch` is the cheap check: exit 0 means tracked. A non-zero exit
 * covers both "not tracked" and "not a git checkout", and the safe answer is the same.
 */
function tracked(dst: string): boolean {
  const result = spawnSync('git', ['ls-files', '--error-unmatch', '--', dst], { stdio: 'ignore', timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL' });
  return result.status === 0;
}

export function main(argv: string[]): void {
  if (argv.length !== 1 && argv.length !== 2) {
    console.error('usage: spec2html.mts SRC.md [DST.html]');
    process.exit(2);
  }
  const src = argv[0] as string;
  const dst = argv[1] ?? distFor(src);

  // The check that protects a hand-written page now that the two live in one directory
  // again: a generated page belongs in the domain's `dist/` and nowhere else, so a DST
  // argument aimed at a source directory is refused before anything is read or written.
  if (!insideDist(dst)) {
    throw new SpecError(
      `${dst}: a rendered page belongs under its domain's dist/, and this path is outside one. ` +
        'Pass no destination and it is derived, or name one inside a dist/.',
    );
  }
  // Kept alongside it because both are cheap and they fail for different reasons: this one
  // catches a page git already carries, which is a file somebody wrote by hand.
  if (tracked(dst)) {
    throw new SpecError(
      `${dst}: already tracked by git; rendering would overwrite a hand-written page. ` +
        'If it should now be generated, `git rm` it first; otherwise render to a different path.',
    );
  }

  let markdown: string;
  try {
    markdown = readFileSync(src, 'utf8');
  } catch (e) {
    // The same shape as every other refusal, `{src}: <what is wrong>`, rather than a stack.
    throw new SpecError(`${src}: ${e instanceof Error ? e.message : String(e)}`);
  }

  const { html, sections } = render(markdown, src);
  // `dist/` is gitignored, so it does not exist in a fresh checkout, and neither does the
  // `archive/` this render may be the first to need under it.
  mkdirSync(dirname(dst), { recursive: true });
  writeFileSync(dst, html, 'utf8');
  console.log(`wrote ${dst} (${sections} sections)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    if (!(e instanceof SpecError)) throw e;
    console.error(e.message);
    process.exit(1);
  }
}
