// The lab commands on the playground: the list, the slug rule, the starters of the four types, the
// gate check and each of its failure cases, and the close flow. A command that writes runs on a
// copy of the experiments in a scratch project (`--root`), so the tracked `lab/` never changes.
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyLab, git } from '../support/lab.mts';
import { lw, PLAYGROUND } from '../support/playground.mts';

const ENV = { NO_COLOR: '1' };
const TYPES = ['ui', 'data', 'model', 'review'];

function lab(args: string[]): { status: number; stdout: string; stderr: string } {
  return lw(['lab', ...args], PLAYGROUND, ENV);
}

interface Row {
  slug: string;
  type: string | null;
  status: string | null;
  custom?: unknown;
  extend?: unknown;
  fault?: string;
}

describe('lw lab list', () => {
  // The list reads commit dates. Devbox can send a checkout without its parent commits.
  let scratch: string;
  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'lw-lab-list-'));
    const folders = await readdir(join(PLAYGROUND, 'lab'), { withFileTypes: true });
    await copyLab(scratch, folders.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name));
  });
  afterAll(async () => {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  });
  const list = (...args: string[]) => lab(['list', '--root', scratch, ...args]);

  it('lists the playground experiments with one of each type, open first', () => {
    const run = list('--json');
    expect(run.status, run.stderr).toBe(0);
    const rows = JSON.parse(run.stdout) as Row[];
    expect(new Set(rows.map((r) => r.type))).toEqual(new Set(TYPES));
    expect(rows.map((r) => r.slug)).toEqual(expect.arrayContaining(['notes-summary', 'notes-ranking', 'notes-tags', 'reply-model', 'reminder-copy', 'notes-board', 'notes-summary-2']));
    const order = ['open', 'picked', 'shipped', 'dropped'];
    const ranks = rows.map((r) => order.indexOf(r.status ?? 'open'));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('filters the list by type and status', () => {
    const run = list('--type', 'data', '--status', 'open', '--json');
    expect((JSON.parse(run.stdout) as Row[]).map((r) => r.slug).sort()).toEqual(['notes-ranking', 'notes-tags']);
  });

  it('gives a folder with a bad meta.json a row that names its fault', async () => {
    const root = await copyLab(await tmpDir(), ['notes-ranking'], { 'lab/broken/meta.json': '{"title": "Broken"' });
    const run = lw(['lab', 'list', '--json', '--root', root], PLAYGROUND, ENV);
    expect(run.status, run.stderr).toBe(0);
    const broken = (JSON.parse(run.stdout) as Row[]).find((r) => r.slug === 'broken');
    expect(broken?.fault).toMatch(/meta\.json/);
    expect(broken?.type).toBeNull();
  });

  it('marks the custom page and the extension with a badge', () => {
    const run = list();
    expect(run.stdout).toMatch(/notes-board .*\[custom\]/);
    expect(run.stdout).toMatch(/notes-summary-2 .*\[extended\]/);
  });

  it('keeps HTML only in an experiment that declares a custom page', async () => {
    const rows = JSON.parse(list('--json').stdout) as Row[];
    for (const row of rows) {
      const files = await readdir(join(PLAYGROUND, 'lab', row.slug), { recursive: true });
      expect(files.some((f) => /\.html?$/.test(String(f))), row.slug).toBe(row.custom !== undefined);
    }
  });
});

describe('lw lab new', () => {
  it('refuses a dated slug and names the slug rule', () => {
    const run = lab(['new', '2026-11-24-x', '--type', 'ui']);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('breaks the slug rule');
  });

  it('writes the starter layout of each of the four types', async () => {
    const root = await copyLab(await tmpDir(), []);
    for (const type of TYPES) {
      const run = lw(['lab', 'new', `try-${type}`, '--type', type, '--root', root], PLAYGROUND, ENV);
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout).toContain(`wrote lab/try-${type}/meta.json`);
    }
    expect(await readdir(join(root, 'lab', 'try-ui', 'variants'))).toEqual(['a.tsx', 'current.tsx']);
    expect(await readdir(join(root, 'lab', 'try-data', 'variants'))).toEqual(['current.mts']);
    expect((await readdir(join(root, 'lab', 'try-model'))).sort()).toEqual(['cases.jsonl', 'meta.json', 'rubric.md', 'variants.json']);
    expect(await readdir(join(root, 'lab', 'try-review'))).toEqual(expect.arrayContaining(['items', 'meta.json']));
  });

  it('proposes the next slug for a second round of a taken one', async () => {
    const root = await copyLab(await tmpDir(), ['notes-ranking']);
    const run = lw(['lab', 'new', 'notes-ranking', '--type', 'data', '--root', root], PLAYGROUND, ENV);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('lw lab new notes-ranking-2 --type data --follows notes-ranking');
  });
});

describe('lw lab check', () => {
  it('passes on the playground and prints one notice per custom page and extension', () => {
    const run = lab(['check']);
    expect(run.status, run.stdout + run.stderr).toBe(0);
    expect(run.stdout).toContain('notice lab/notes-board: custom page: ');
    expect(run.stdout).toContain('notice lab/notes-summary-2: extension: ');
    expect(run.stdout).toContain('lab check: 0 failures, 2 notices');
  });
});

/** One broken experiment per failure case of the check, in one scratch project. */
const BROKEN = {
  'lab/no-meta/notes.txt': 'no meta.json here\n',
  'lab/dated/meta.json': { title: 'Dated', type: 'data', status: 'open', question: 'Q?', variants: [{ id: 'a', name: 'A' }], date: '2026-11-24' },
  'lab/dated/variants/a.py': 'def transform(input):\n    return {"rows": [], "metrics": {}}\n',
  'lab/Bad_Slug/meta.json': { title: 'Bad', type: 'review', status: 'open', question: 'Q?', variants: [{ id: 'a', name: 'A' }], ask: { kind: 'label', question: 'Ok?' } },
  'lab/links/meta.json': {
    title: 'Links',
    type: 'review',
    status: 'open',
    question: 'Q?',
    variants: [{ id: 'a', name: 'A' }],
    ask: { kind: 'label', question: 'Ok?' },
    follows: 'missing-round',
    spec: 'docs/specs/missing.md',
    abtest: 'no.such.test',
  },
  'lab/no-reason/meta.json': { title: 'Dropped', type: 'review', status: 'dropped', question: 'Q?', variants: [{ id: 'a', name: 'A' }], ask: { kind: 'label', question: 'Ok?' } },
  'lab/answers-bad/meta.json': { title: 'Answers', type: 'review', status: 'open', question: 'Q?', variants: [{ id: 'a', name: 'A' }], ask: { kind: 'choice', question: 'Which?' } },
  'lab/answers-bad/answers/ann/main.json': { item: 'main', kind: 'choice', value: 'z', person: 'ann', at: '2026-11-24T10:00:00Z', files: {} },
  'lab/answers-bad/answers/bob/main.json': { item: 'main' },
  'lab/page/meta.json': { title: 'Page', type: 'review', status: 'open', question: 'Q?', variants: [{ id: 'a', name: 'A' }], ask: { kind: 'label', question: 'Ok?' } },
  'lab/page/index.html': '<!doctype html><p>a page</p>\n',
  'lab/page/extend.tsx': 'export const below = () => null;\n',
  'lab/types/meta.json': { title: 'Types', type: 'data', status: 'open', question: 'Q?', variants: [{ id: 'a', name: 'A' }] },
  'lab/types/variants/a.mts': 'export function transform(input: unknown): number { return "not a number"; }\n',
  'lab/mixed/meta.json': { title: 'Mixed', type: 'data', status: 'open', question: 'Q?', variants: [{ id: 'a', name: 'A' }] },
  'lab/mixed/variants/a.mts': 'export function transform() { return { rows: [], metrics: {} }; }\n',
  'lab/mixed/variants/b.py': 'def transform(input):\n    return {"rows": [], "metrics": {}}\n',
  'lab/imported/meta.json': { title: 'Imported', type: 'review', status: 'open', question: 'Q?', variants: [{ id: 'a', name: 'A' }], ask: { kind: 'label', question: 'Ok?' } },
  'lab/imported/shared.mts': 'export const x = 1;\n',
  'tools/report.mts': "import { x } from '../lab/imported/shared.mts';\nexport const y = x;\n",
};

describe('lw lab check on broken experiments', () => {
  let lines: string[] = [];
  let status = 0;
  let scratch = '';

  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true });
  });

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'lw-lab-check-'));
    const root = await copyLab(scratch, [], BROKEN);
    await writeFile(join(root, 'lab', 'page', 'big.bin'), Buffer.alloc(5_000_001));
    git(root, ['add', 'lab', 'tools']);
    git(root, ['commit', '--quiet', '-m', 'broken']);
    const run = lw(['lab', 'check', '--root', root], PLAYGROUND, ENV);
    lines = run.stdout.split('\n');
    status = run.status;
  });

  /** The failure line of `folder` that holds `text`. */
  const lineOf = (folder: string, text: string | RegExp): string | undefined =>
    lines.filter((l) => l.startsWith(`${folder}: `)).find((l) => (typeof text === 'string' ? l.includes(text) : text.test(l)));

  it('exits 1 and counts the failures on its last line', () => {
    expect(status).toBe(1);
    expect(lines.filter((l) => l !== '').at(-1)).toMatch(/^lab check: \d+ failures, 0 notices$/);
  });

  it('names a folder without meta.json and a meta.json with a date', () => {
    expect(lineOf('lab/no-meta', 'meta.json'), lines.join('\n')).toBeDefined();
    expect(lineOf('lab/dated', /date/), lines.join('\n')).toBeDefined();
  });

  it('names a folder that breaks the slug rule', () => {
    expect(lineOf('lab/Bad_Slug', 'breaks the slug rule'), lines.join('\n')).toBeDefined();
  });

  it('names a follows, a spec and an abtest that name nothing', () => {
    expect(lineOf('lab/links', 'follows names missing-round'), lines.join('\n')).toBeDefined();
    expect(lineOf('lab/links', 'docs/specs/missing.md'), lines.join('\n')).toBeDefined();
    expect(lineOf('lab/links', 'abtest names no.such.test, which is no test of abtests'), lines.join('\n')).toBeDefined();
  });

  it('names a status without its fields', () => {
    expect(lineOf('lab/no-reason', /reason/), lines.join('\n')).toBeDefined();
  });

  it('names an answer of an unknown variant and an answer that breaks the schema', () => {
    expect(lineOf('lab/answers-bad', 'answers/ann/main.json names unknown variant z'), lines.join('\n')).toBeDefined();
    expect(lineOf('lab/answers-bad', 'answers/bob/main.json breaks the answer schema'), lines.join('\n')).toBeDefined();
  });

  it('names a tracked file over the size cap', () => {
    expect(lineOf('lab/page', 'lab/page/big.bin is 5000001 bytes'), lines.join('\n')).toBeDefined();
  });

  it('names an HTML page without custom and extend.tsx without extend', () => {
    expect(lineOf('lab/page', 'holds index.html and meta.json has no custom'), lines.join('\n')).toBeDefined();
    expect(lineOf('lab/page', 'holds extend.tsx and meta.json has no extend'), lines.join('\n')).toBeDefined();
  });

  it('names an open data experiment whose types fail', () => {
    expect(lineOf('lab/types', 'type check failed'), lines.join('\n')).toBeDefined();
  });

  it('names a data experiment that mixes TS and Python', () => {
    expect(lineOf('lab/mixed', 'variants/ mixes .mts and .py files'), lines.join('\n')).toBeDefined();
  });

  it('names a file outside lab that imports a file inside it', () => {
    expect(lineOf('lab/imported', 'tools/report.mts imports ../lab/imported/shared.mts, a file inside lab/'), lines.join('\n')).toBeDefined();
  });
});

describe('lw lab pick, ship and drop', () => {
  it('writes the pick, refuses an unknown variant, and leaves the folder in place', async () => {
    const root = await copyLab(await tmpDir(), ['notes-ranking']);
    const unknown = lw(['lab', 'pick', 'notes-ranking', 'z', '--root', root], PLAYGROUND, ENV);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain('lab/notes-ranking has no variant z. The variants are current, opens, blend.');
    const run = lw(['lab', 'pick', 'notes-ranking', 'blend', '--note', 'fresh notes rise', '--root', root], PLAYGROUND, ENV);
    expect(run.status, run.stderr).toBe(0);
    const meta = JSON.parse(await readFile(join(root, 'lab', 'notes-ranking', 'meta.json'), 'utf8')) as Record<string, unknown>;
    expect(meta).toMatchObject({ status: 'picked', picked: ['blend'], note: 'fresh notes rise' });
  });

  it('refuses to ship without --ref and without a spec', async () => {
    const root = await copyLab(await tmpDir(), ['notes-ranking']);
    expect(lw(['lab', 'pick', 'notes-ranking', 'opens', '--root', root], PLAYGROUND, ENV).status).toBe(0);
    const noRef = lw(['lab', 'ship', 'notes-ranking', '--root', root], PLAYGROUND, ENV);
    expect(noRef.status).toBe(2);
    expect(noRef.stderr).toContain('lw lab ship needs --ref <commit or version>');
    const noSpec = lw(['lab', 'ship', 'notes-ranking', '--ref', 'HEAD', '--root', root], PLAYGROUND, ENV);
    expect(noSpec.status).toBe(1);
    expect(noSpec.stderr).toContain('lab/notes-ranking has no spec');
  });

  it('drops an experiment with its reason, and a dropped one stays final', async () => {
    const root = await copyLab(await tmpDir(), ['notes-tags']);
    const run = lw(['lab', 'drop', 'notes-tags', '--reason', 'tags move to the search spec', '--root', root], PLAYGROUND, ENV);
    expect(run.status, run.stderr).toBe(0);
    expect(JSON.parse(await readFile(join(root, 'lab', 'notes-tags', 'meta.json'), 'utf8'))).toMatchObject({ status: 'dropped', reason: 'tags move to the search spec' });
    expect(lw(['lab', 'pick', 'notes-tags', 'current', '--root', root], PLAYGROUND, ENV).status).toBe(1);
  });
});

describe('lw lab --help', () => {
  it('lists every subcommand of the lab', () => {
    const run = lab(['--help']);
    expect(run.status).toBe(0);
    for (const sub of ['open', 'list', 'new', 'check', 'run', 'stop', 'shot', 'pick', 'ship', 'drop', 'unblind']) expect(run.stdout).toContain(`lw lab ${sub}`);
  });
});
