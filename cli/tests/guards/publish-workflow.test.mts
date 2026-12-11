// The release workflow: a tag runs the full gate, a build job packs with the publish script that a
// laptop also runs, and a publish job with no dependency install publishes the packed files.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const workflow = (name: string): string => readFileSync(fileURLToPath(new URL(`../../../.github/workflows/${name}`, import.meta.url)), 'utf8');
const PUBLISH = workflow('publish.yml');

/** The text of job `name` of a workflow: from its key line to the next job key. */
function job(text: string, name: string): string {
  const start = text.indexOf(`\n  ${name}:\n`);
  if (start < 0) throw new Error(`no job ${name}`);
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe('publish workflow', () => {
  it('runs for a version tag after the full gate and passes the gate no secret', () => {
    expect(PUBLISH).toContain('tags: ["v[0-9]+.[0-9]+.[0-9]+"]');
    expect(job(PUBLISH, 'gate')).toMatch(/^ {4}uses: \.\/\.github\/workflows\/gate\.yml$/m);
    expect(PUBLISH).not.toContain('secrets: inherit');
    expect(job(PUBLISH, 'build')).toMatch(/^ {4}needs: gate$/m);
    expect(job(PUBLISH, 'publish')).toMatch(/^ {4}needs: build$/m);
  });

  it('packs the tag through tools/release/publish.mts in a job that can only read', () => {
    // publish.mts holds the tag checks, the uv check of the tag and the pack, so a laptop runs the
    // same steps with pnpm lw-publish (tools/tests/unit/release/publish.test.mts).
    const build = job(PUBLISH, 'build');
    expect(build).toContain('run: node --import tsx tools/release/publish.mts "$GITHUB_REF_NAME" --no-gate --pack-only');
    expect(build).toMatch(/^ {4}permissions:\n {6}contents: read\n {4}steps:$/m);
    expect(build).not.toContain('id-token');
    expect(build).toContain('actions/upload-artifact@');
  });

  it('publishes with npm trusted publishing in a job with no cache and no dependency install', () => {
    const publish = job(PUBLISH, 'publish');
    expect(publish).toContain('run: node tools/release/publish-dist.mjs "$GITHUB_REF_NAME"');
    expect(publish).toMatch(/^ {6}id-token: write$/m);
    // Trusted publishing needs npm 11.5.1 or later, and Node 22 ships npm 10.
    expect(publish).toMatch(/^ {6}- run: npm install --global npm@11\.\d+\.\d+$/m);
    expect(publish).not.toMatch(/cache:|pnpm|tsx/);
    expect(publish).toContain('actions/download-artifact@');
    expect(PUBLISH).not.toContain('secrets.NPM_TOKEN');
    expect(publish).toContain('GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}');
  });
});

describe('gate workflow', () => {
  it('passes the reusable devbox-client workflow no secret', () => {
    expect(workflow('gate.yml')).not.toContain('secrets: inherit');
  });
});

describe('docs-pages workflow', () => {
  it('gives pages: write and id-token: write to the deploy job only', () => {
    const docs = workflow('docs-pages.yml');
    expect(docs.slice(0, docs.indexOf('\njobs:\n'))).not.toMatch(/pages: write|id-token: write/);
    expect(job(docs, 'build')).not.toMatch(/pages: write|id-token: write/);
    expect(job(docs, 'deploy')).toMatch(/^ {4}permissions:\n {6}pages: write\n {6}id-token: write$/m);
  });
});
