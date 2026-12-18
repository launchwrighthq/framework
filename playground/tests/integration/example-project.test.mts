// A project of `lw new` builds its own example with `lw example record` and `lw example build`.
// The project sits in the OS temp folder and installs against this checkout with no network. It
// gets the console app and the recorder server of fixtures/example-project, one entry of
// `build.examples` and one primary action. The two slow lw commands run once, each in its own beforeAll.
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureFileName } from '@launchwrighthq/http/demo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BROWSERS_PATH, linkWorkspace, lw, PLAYGROUND } from '../support/playground.mts';

const NAME = 'notes';
const BASE = '/acme/examples/notes/';
const FIXTURE = join(PLAYGROUND, 'fixtures', 'example-project');
/** The primary action of the example. The recorder server answers each method of `/v1/notes` with the notes answer. */
const ACTION = { page: '/', label: 'Add note', method: 'POST', path: '/v1/notes', body: { title: 'Groceries' } };
const ENTRY = [
  'build: {',
  '      examples: {',
  `        ${NAME}: {`,
  "          title: 'Notes example', kind: 'console', app: 'apps/console', kit: 'react', frame: 'desktop',",
  `          base: '${BASE}',`,
  "          server: { command: 'node examples/server.mjs', readyPath: '/ready' },",
  "          signIn: '/auth/demo',",
  '        },',
  '      },',
  '    },',
].join('\n');

interface Answers {
  session: unknown;
  notes: { items: Array<{ title: string }> };
}

type Run = ReturnType<typeof lw>;

const scratch: string[] = [];
let root = '';
let recorded: Run | undefined;
let built: Run | undefined;

/** A project of `lw new` with a console app, the recorder server and the example entry, linked to this checkout. */
async function exampleProject(): Promise<string> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'lw-example-project-')));
  scratch.push(base);
  const made = lw(['new', 'acme', '--modules', 'http,db,build,console', '--no-install'], base);
  if (made.status !== 0) throw new Error(`lw new failed: ${made.stdout}${made.stderr}`);
  const project = join(base, 'acme');
  const add = lw(['add', 'app', 'console', '--runtime', 'web'], project);
  if (add.status !== 0) throw new Error(`lw add app failed: ${add.stdout}${add.stderr}`);
  await cp(FIXTURE, project, { recursive: true });
  const config = join(project, 'launchwright.config.ts');
  const text = await readFile(config, 'utf8');
  if (!text.includes('build: {},')) throw new Error(`${config} has no empty build section`);
  await writeFile(config, text.replace('build: {},', ENTRY));
  await mkdir(join(project, 'examples', NAME), { recursive: true });
  await writeFile(join(project, 'examples', NAME, 'actions.json'), JSON.stringify({ actions: [ACTION] }));
  await linkWorkspace(project);
  await linkWorkspace(join(project, 'apps', 'console'));
  return project;
}

/** The output of a run, for the message of a failed status check. */
function output(run: Run | undefined): string {
  return run === undefined ? 'the command did not run' : run.stdout + run.stderr;
}

async function answers(): Promise<Answers> {
  return JSON.parse(await readFile(join(FIXTURE, 'examples', 'answers.json'), 'utf8')) as Answers;
}

beforeAll(async () => {
  root = await exampleProject();
  // The test runner can move HOME, so the browser cache is named by path.
  recorded = lw(['example', 'record', NAME], root, { PLAYWRIGHT_BROWSERS_PATH: BROWSERS_PATH });
});

beforeAll(() => {
  built = lw(['example', 'build', NAME], root);
});

afterAll(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

describe('lw example in a project of lw new', () => {
  it('records one fixture file per API answer and per action of the recorder server', async () => {
    expect(recorded?.status, output(recorded)).toBe(0);
    const files = await readdir(join(root, 'examples', NAME, 'fixtures'));
    expect(files.sort()).toEqual([fixtureFileName('GET', '/auth/demo', ''), fixtureFileName('GET', '/v1/notes', 'page=1'), fixtureFileName('POST', '/v1/notes', '')].sort());
  });

  it('keeps the answer of the action as a write fixture', async () => {
    expect(recorded?.status, output(recorded)).toBe(0);
    const fixture = JSON.parse(await readFile(join(root, 'examples', NAME, 'fixtures', fixtureFileName('POST', '/v1/notes', '')), 'utf8')) as unknown;
    expect(fixture).toEqual({ method: 'POST', path: '/v1/notes', query: '', status: 200, body: (await answers()).notes });
  });

  it('keeps the answer of the recorder server in the notes fixture', async () => {
    expect(recorded?.status, output(recorded)).toBe(0);
    const fixture = JSON.parse(await readFile(join(root, 'examples', NAME, 'fixtures', fixtureFileName('GET', '/v1/notes', 'page=1')), 'utf8')) as unknown;
    expect(fixture).toEqual({ method: 'GET', path: '/v1/notes', query: 'page=1', status: 200, body: (await answers()).notes });
  });

  it('writes index.html and an equal 404.html into the build folder', async () => {
    expect(built?.status, output(built)).toBe(0);
    const out = join(root, 'dist', 'examples', NAME);
    expect(await readFile(join(out, '404.html'), 'utf8')).toBe(await readFile(join(out, 'index.html'), 'utf8'));
  });

  it('loads the built scripts from the base path of the entry', async () => {
    expect(built?.status, output(built)).toBe(0);
    const html = await readFile(join(root, 'dist', 'examples', NAME, 'index.html'), 'utf8');
    expect(html).toMatch(new RegExp(`<script type="module"[^>]* src="${BASE}assets/[^"]+\\.js"`));
  });

  it('bundles the recorded notes answer into the demo build', async () => {
    expect(built?.status, output(built)).toBe(0);
    const assets = join(root, 'dist', 'examples', NAME, 'assets');
    const scripts = (await readdir(assets)).filter((f) => f.endsWith('.js'));
    const texts = await Promise.all(scripts.map((f) => readFile(join(assets, f), 'utf8')));
    const title = (await answers()).notes.items[0]?.title ?? 'answers.json holds no note';
    expect(texts.some((t) => t.includes(title))).toBe(true);
  });
});
