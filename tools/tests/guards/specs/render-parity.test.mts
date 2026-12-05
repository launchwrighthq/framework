// Renderer parity: `ah spec render` and the TypeScript renderer write the same page for every
// spec fixture in tools/fixtures/specs/. Each fixture folder is a project of its own with the
// default spec folder `docs/specs/`, because the specs of this repository live in the private
// notes repository, which a public clone does not have.
// A fixture holds a construct that no real spec writes yet. The TypeScript renderer stays in the
// qa module for the QA report, so it is the reference that the Python port must match.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { AGENT_HARNESS_DIR } from '@launchwrighthq/harness';
import { render } from '@launchwrighthq/qa-adapter/render';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const FIXTURES = join(ROOT, 'tools', 'fixtures', 'specs');
const LAUNCHER = join(AGENT_HARNESS_DIR, 'bin', 'ah');

/** Every Markdown spec under `folder`, relative to `project`, the rendered page folders left out. */
function specs(project: string, folder: string = project): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === 'dist' ? [] : specs(project, path);
    return entry.name.endsWith('.md') ? [relative(project, path)] : [];
  });
}

/** The page that `ah spec render` writes for `spec` of `project`, or the reason it wrote none. */
function pythonPage(project: string, spec: string, out: string): string {
  const done = spawnSync('python3', [LAUNCHER, 'spec', 'render', spec, '--out', out], {
    cwd: project,
    encoding: 'utf8',
    env: { ...process.env, AH_ROOT: project },
  });
  const page = done.stdout.match(/^wrote (.+) \(\d+ sections\)\n$/)?.[1];
  if (done.status !== 0 || page === undefined) return `ah spec render exited ${done.status}: ${done.stderr}`;
  return readFileSync(resolve(project, page), 'utf8');
}

describe('ah spec render', () => {
  it.each(readdirSync(FIXTURES))('writes the page of the TypeScript renderer for every spec of fixture %s', async (name) => {
    const project = join(FIXTURES, name);
    const all = specs(project);
    const out = join(await tmpDir(), 'dist');
    const differ = all.filter((spec) => pythonPage(project, spec, out) !== render(readFileSync(join(project, spec), 'utf8'), spec).html);
    expect(all.length).toBeGreaterThan(0);
    expect(differ).toEqual([]);
  });
});
