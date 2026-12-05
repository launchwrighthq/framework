// Renderer parity: `ah spec render` and the TypeScript renderer write
// the same page for every spec in private/specs/, when the folder exists, and for every spec fixture
// in tools/fixtures/specs/.
// A fixture holds a construct that no real spec writes yet. The TypeScript renderer stays in the
// qa module for the QA report, so it is the reference that the Python port must match.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { AGENT_HARNESS_DIR } from '@launchwrighthq/harness';
import { render } from '@launchwrighthq/qa-adapter/render';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const SPECS = join(ROOT, 'private', 'specs');
const FIXTURES = join(ROOT, 'tools', 'fixtures', 'specs');
const LAUNCHER = join(AGENT_HARNESS_DIR, 'bin', 'ah');

/** Every Markdown spec under `folder`, the rendered page folders left out. */
function specs(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === 'dist' ? [] : specs(path);
    return entry.name.endsWith('.md') ? [relative(ROOT, path)] : [];
  });
}

/** The page that `ah spec render` writes for `spec`, or the reason it wrote none. */
function pythonPage(spec: string, out: string): string {
  const done = spawnSync('python3', [LAUNCHER, 'spec', 'render', spec, '--out', out], { cwd: ROOT, encoding: 'utf8' });
  const page = done.stdout.match(/^wrote (.+) \(\d+ sections\)\n$/)?.[1];
  if (done.status !== 0 || page === undefined) return `ah spec render exited ${done.status}: ${done.stderr}`;
  return readFileSync(resolve(ROOT, page), 'utf8');
}

describe('ah spec render', () => {
  it.each([SPECS, FIXTURES].filter((folder) => existsSync(folder)).map((folder) => relative(ROOT, folder)))('writes the page of the TypeScript renderer for every spec in %s', async (folder) => {
    const all = specs(join(ROOT, folder));
    const out = join(await tmpDir(), 'dist');
    const differ = all.filter((spec) => pythonPage(spec, out) !== render(readFileSync(join(ROOT, spec), 'utf8'), spec).html);
    expect(all.length).toBeGreaterThan(0);
    expect(differ).toEqual([]);
  });
});
