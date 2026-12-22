import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { fakeClock, tmpDir } from '@launchwrighthq/testing';
import { FakeTarget } from '@launchwrighthq/testing/commands';
import { describe, expect, it } from 'vitest';
import { archiveLines } from '../../../repo/qa-archive.mts';
import { decodeRequest } from '../../../repo/qa-host.mts';
import { parseQaArgs, runQa } from '../../../repo/qa.mts';

const SLUG = '2026-02-03-my-change';
const PLAN = 'playground/.lw/qa/my-change.shots.json';
const PLAN_TEXT = '{"title":"My change","shots":[]}';
const IMAGE = `assets/${SLUG}/desktop-page.member.png`;

function write(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** A repository with the plan, and a target whose output carries a pass with one screenshot. */
async function repo(code = 0) {
  const root = await tmpDir();
  write(root, { [PLAN]: PLAN_TEXT });
  const host = await tmpDir();
  const entries = [{ path: IMAGE, sha256: sha256(Buffer.from('pixels')) }];
  write(host, { [`${SLUG}.md`]: '# QA: My change\n', [`${SLUG}.shots.json`]: '{"narrowed":true}', [IMAGE]: 'pixels', [`assets/${SLUG}/results.jsonl`]: '{}\n', [`assets/${SLUG}/evidence.lock.json`]: JSON.stringify({ entries }) });
  const target = new FakeTarget({ code, output: ['==> setup', ...archiveLines(host)] });
  const lines: string[] = [];
  const clock = fakeClock('2026-02-03T10:00:00Z');
  const image = join(root, 'playground/.lw/qa', SLUG, IMAGE);
  return { root, target, lines, image, run: (args: string[]) => runQa(args, { root, target, clock, out: (line) => void lines.push(line) }) };
}

describe('parseQaArgs', () => {
  it('takes the playground plan when no plan is named', () => {
    expect(parseQaArgs(['--only', 'profile.member'])).toEqual({ plan: 'playground/qa/2026-11-12-playground.shots.json', check: null, filter: ['--only', 'profile.member'] });
  });

  it('refuses an unknown flag and prints the usage', () => {
    expect(() => parseQaArgs(['--rows', 'a'])).toThrow(/usage: pnpm lw-qa/);
  });

  it('refuses another flag beside --check', () => {
    expect(() => parseQaArgs(['--check', SLUG, '--only', 'a'])).toThrow(/--check takes no other flag/);
  });
});

describe('runQa', () => {
  it('sends the plan text and the row filter to the host', async () => {
    const r = await repo();
    await r.run(['--plan', PLAN, '--only', "a.b,it's"]);
    const word = r.target.execs[0]?.command.split(' ').at(-1) ?? '';
    expect(word).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(decodeRequest(word)).toEqual({ slug: SLUG, plan: PLAN_TEXT, filter: ['--only', "a.b,it's"] });
  });

  it('unpacks the evidence beside the report and prints the report path', async () => {
    const r = await repo();
    expect(await r.run(['--plan', PLAN])).toBe(0);
    expect(readFileSync(r.image, 'utf8')).toBe('pixels');
    expect(r.lines).toEqual(['==> setup', `lw-qa: report playground/.lw/qa/${SLUG}/${SLUG}.md`, 'lw-qa: files that match the ledger: 1']);
  });

  it('exits with the code of a failed pass and keeps its evidence', async () => {
    const r = await repo(1);
    expect(await r.run(['--plan', PLAN])).toBe(1);
    expect(readFileSync(r.image, 'utf8')).toBe('pixels');
  });

  it('exits 1 on --check after one byte of the evidence changed', async () => {
    const r = await repo();
    await r.run(['--plan', PLAN]);
    expect(await r.run(['--check', SLUG])).toBe(0);
    writeFileSync(r.image, 'pixelz');
    expect(await r.run(['--check', SLUG])).toBe(1);
    expect(r.lines.at(-1)).toBe(`lw-qa: ${IMAGE} differs from its hash in the ledger`);
  });

  it('exits 1 on --check when a file is not in the ledger', async () => {
    const r = await repo();
    await r.run(['--plan', PLAN]);
    writeFileSync(join(dirname(r.image), 'extra.png'), 'x');
    expect(await r.run(['--check', SLUG])).toBe(1);
    expect(r.lines.at(-1)).toBe(`lw-qa: assets/${SLUG}/extra.png is not in the ledger`);
  });

  it('exits 1 when a green host run sends no archive', async () => {
    const r = await repo();
    r.target.output = ['nothing'];
    expect(await r.run(['--plan', PLAN])).toBe(1);
  });

  it('exits 3 when devbox did not run the rows', async () => {
    const r = await repo();
    r.target.infra = { code: 'unreachable', message: 'no target answered' };
    expect(await r.run(['--plan', PLAN])).toBe(3);
  });

  it('adds no line to the refusal of a wrong row and exits 2', async () => {
    const r = await repo(2);
    r.target.output = ['lw-qa: the plan has no row "nope"'];
    expect(await r.run(['--plan', PLAN, '--only', 'nope'])).toBe(2);
    expect(r.lines).toEqual(['lw-qa: the plan has no row "nope"']);
  });

  it('keeps every row of a plan inside the output folder, and the other files there', async () => {
    const r = await repo();
    const folder = `playground/.lw/qa/${SLUG}`;
    const plan = `${folder}/${SLUG}.shots.json`;
    write(r.root, { [plan]: PLAN_TEXT, [`${folder}/notes.txt`]: 'mine' });
    // The second run finds the report of the first one in the folder.
    expect(await r.run(['--plan', plan, '--only', 'a'])).toBe(0);
    expect(await r.run(['--plan', plan, '--only', 'a'])).toBe(0);
    expect(readFileSync(join(r.root, plan), 'utf8')).toBe(PLAN_TEXT);
    expect(readFileSync(join(r.root, folder, 'notes.txt'), 'utf8')).toBe('mine');
    expect(readFileSync(r.image, 'utf8')).toBe('pixels');
    expect(r.lines).toContain(`lw-qa: kept ${plan} with all of its rows. The report covers only the rows of this run.`);
  });

  it('refuses a folder with evidence of another tool before it runs a row', async () => {
    const r = await repo();
    write(r.root, { [`playground/.lw/qa/${SLUG}/assets/${SLUG}/old.png`]: 'old' });
    await expect(r.run(['--plan', PLAN])).rejects.toMatchObject({ code: 'qa.args', message: expect.stringMatching(/no earlier run/) });
    expect(r.target.execs).toEqual([]);
  });

  it('refuses a plan inside the evidence folder that a run replaces', async () => {
    const r = await repo();
    const plan = `playground/.lw/qa/${SLUG}/assets/${SLUG}/${SLUG}.shots.json`;
    write(r.root, { [plan]: PLAN_TEXT, [`playground/.lw/qa/${SLUG}/${SLUG}.md`]: 'old' });
    await expect(r.run(['--plan', plan])).rejects.toMatchObject({ code: 'qa.args' });
    expect(existsSync(join(r.root, plan))).toBe(true);
  });

  it('refuses a plan name that leaves the report folder', async () => {
    const r = await repo();
    await expect(r.run(['--check', '../intake'])).rejects.toThrow(/is no report name/);
  });
});
