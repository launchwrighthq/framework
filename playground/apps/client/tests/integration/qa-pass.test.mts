// The playground QA pass, end to end on loopback: the QA world on its own PGlite
// database, the QA API (`lw qa world api`), the fake Bot API with its chat page, the Mini App dev
// surface of tests/support/mini-dev.mts with the persona launch and the web dev server with
// `/__states`. `lw qa session run` runs a four-row plan on the legs desktop, mobile-web, miniapp
// and telegram-fake in Chromium, `lw qa report update` writes the report, and
// `lw qa report check` passes it. Then the negative
// checks run on copies of the report folder. An issue pass from a fake intake record
// states the issue in section 4 and links the reporter media.
// The preset shuffles the tests of a file, so each step that later checks need (the world reset,
// the job run, the session run and the report update) runs in a beforeAll, and the tests check
// what the steps left.
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { asTenant, DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import {
  createPlaywrightTarget,
  createStatesCommand,
  createTargetRegistry,
  type LedgerEntry,
  qaCommand,
  type QaCommandOptions,
  qaConfig,
  writeIssue,
} from '@launchwrighthq/qa-adapter';
import { patternPng } from '@launchwrighthq/qa-adapter/testing';
import { listWorld, loadRegistry, openWorld, qaFakeBots, qaTelegramId, registryHash } from '@launchwrighthq/qa-adapter/world';
import { webhookSecret } from '@launchwrighthq/telegram';
import { type FakeTelegram, serveFakeTelegram } from '@launchwrighthq/telegram/testing';
import { createServer, mergeConfig, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { playgroundSections } from '../../../api/src/main.mts';
import { noteTitles } from '../../../api/src/modules/notes/index.mts';
import { WELCOME_NOTE } from '../../../api/src/jobs/notes_welcome.job.mts';
import { FIRST_NOTE } from '../../../api/src/telegram/start.world.mts';
import webConfig from '../../vite.config.ts';
import projectConfig from '../../../../launchwright.config.ts';
import { qaApp } from '../../../api/tests/support/qa-app.mts';
import { miniDevConfig } from '../../../../tests/support/mini-dev.mts';
import { BROWSERS_PATH, headlessShell, PLAYGROUND } from '../../../../tests/support/playground.mts';

const CLIENT = join(PLAYGROUND, 'apps/client');
const SLUG = '2026-11-12-playground';
const PLAN = join(PLAYGROUND, 'qa', `${SLUG}.shots.json`);
const SPEC = 'docs/specs/archive/2026-11-12-launchwright-qa-design.md';
const BOT_ID = Number(projectConfig.modules.telegram.bots.brand.token.split(':')[0]);
const WELCOME = 'Welcome to the playground bot.';

let work: string;

/** The exit code and the output lines of one `lw qa` call. */
interface QaRun {
  code: number;
  out: string[];
  err: string[];
}

let reset: QaRun;
let worldList: QaRun;
let jobList: QaRun;
let jobRun: QaRun;
/** The note titles of the default tenant on the QA database right after the job run. */
let titlesAfterJob: string[];
let sections: Record<string, unknown>;
let fake: FakeTelegram;
let apiPort: number;
const playwright = () => createPlaywrightTarget({ executablePath: headlessShell() });

/** A free loopback port. Config `qa.apiPort` takes a fixed port, so the test picks one first. */
async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  return port;
}

/** The options of one `lw qa` call, with its output lines. */
function cli(extra: Partial<QaCommandOptions> = {}): { out: string[]; err: string[]; opts: QaCommandOptions } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, opts: { cwd: PLAYGROUND, env: 'local', config: sections, out: (l) => void out.push(l), err: (l) => void err.push(l), ...extra } };
}

/** Runs `lw qa <args>` and keeps its exit code and output lines. */
async function qaRun(args: string[], extra: Partial<QaCommandOptions> = {}): Promise<QaRun> {
  const c = cli(extra);
  const code = await qaCommand.run(args, c.opts);
  return { code, out: c.out, err: c.err };
}

function qaSection(): Record<string, unknown> {
  return sections['qa'] as Record<string, unknown>;
}

async function ledger(dir: string, slug: string): Promise<LedgerEntry[]> {
  return (JSON.parse(await readFile(join(dir, 'assets', slug, 'evidence.lock.json'), 'utf8')) as { entries: LedgerEntry[] }).entries;
}

beforeAll(async () => {
  vi.stubEnv('PLAYWRIGHT_BROWSERS_PATH', BROWSERS_PATH);
  await mkdir(join(PLAYGROUND, '.lw'), { recursive: true });
  work = await mkdtemp(join(PLAYGROUND, '.lw', 'qa-pass-'));
  await cp(PLAN, join(work, `${SLUG}.shots.json`));
  apiPort = await freePort();
  const base = playgroundSections();
  const registry = await loadRegistry(PLAYGROUND);
  const bots = qaFakeBots(base, registryHash(listWorld(registry)));
  const personas = registry.personas.map((p) => ({ id: p.id, telegramId: qaTelegramId(p.id), firstName: `QA ${p.id}` }));
  fake = await serveFakeTelegram({ env: 'local', bots, personas });
  sections = {
    ...base,
    qa: {
      ...(base['qa'] as Record<string, unknown>),
      app: 'apps/api/tests/support/qa-app.mts',
      database: 'playground_qa_pass',
      apiPort,
      telegramUrl: fake.url,
      reportDir: relative(PLAYGROUND, work),
    },
  };

  // The QA world steps, in order: seed, list, then the job on the seeded world.
  reset = await qaRun(['world', 'reset']);
  worldList = await qaRun(['world', 'list', '--json']);
  jobList = await qaRun(['job']);
  jobRun = await qaRun(['job', 'run', 'app.notes_welcome', '--tenant', DEFAULT_TENANT_ID]);
  const qa = qaConfig.parse(qaSection());
  const world = await openWorld(qaApp, sections, 'local', { root: PLAYGROUND, database: 'playground_qa_pass', telegramUrl: qa.telegramUrl, registryHash: 'check' });
  try {
    titlesAfterJob = await asTenant(DEFAULT_TENANT_ID, () => noteTitles(world.app.get(DB)));
  } finally {
    await world.close();
  }
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await fake?.close();
  if (work) await rm(work, { recursive: true, force: true });
});

describe('QA world', () => {
  it('lw qa world reset seeds two personas and one fact on the QA database', () => {
    expect({ value: reset.code, detail: reset.err.join('\n') }).toMatchObject({ value: 0 });
    expect(reset.out.at(-1)).toMatch(/^seeded 3 entries, registry /);
    expect(worldList.code).toBe(0);
    const entries = (JSON.parse(worldList.out.join('\n')) as { entries: Array<{ kind: string; id: string }> }).entries;
    expect(entries.map((e) => `${e.kind}:${e.id}`).sort()).toEqual(['fact:notes.first-note', 'persona:member', 'persona:newcomer']);
  });

  it('lw qa job lists the playground job and runs it once on the QA app', () => {
    expect({ value: jobList.code, detail: jobList.err.join('\n') }).toMatchObject({ value: 0 });
    expect(jobList.out).toContain('app.notes_welcome');
    expect({ value: jobRun.code, detail: jobRun.err.join('\n') }).toMatchObject({ value: 0 });
    expect(jobRun.out).toEqual(['ran app.notes_welcome once on playground_qa_pass']);
    expect([...titlesAfterJob].sort()).toEqual([FIRST_NOTE, WELCOME_NOTE].sort());
  });
});

describe('QA pass on four legs', () => {
  const stop = new AbortController();
  let api: Promise<number>;
  let web: ViteDevServer;
  let mini: ViteDevServer;
  const apiUrl = () => `http://127.0.0.1:${apiPort}`;
  const urlOf = (server: ViteDevServer) => `http://127.0.0.1:${(server.httpServer?.address() as AddressInfo).port}`;
  const report = () => join(work, `${SLUG}.md`);
  let session: QaRun;
  let update: QaRun;
  let check: QaRun;

  beforeAll(async () => {
    const c = cli({ signal: stop.signal });
    let listening!: () => void;
    const ready = new Promise<void>((resolve) => (listening = resolve));
    c.opts.out = (line) => {
      c.out.push(line);
      if (line.startsWith('qa api on ')) listening();
    };
    api = qaCommand.run(['world', 'api'], c.opts);
    await Promise.race([ready, api.then((code) => Promise.reject(new Error(`lw qa world api exited ${code}: ${c.err.join('\n')}`)))]);

    // The QA API holds the fake token of the bot; the fake Bot API sends the chat page updates to its webhook.
    const token = qaFakeBots(sections, registryHash(listWorld(await loadRegistry(PLAYGROUND))))[0]?.token;
    if (token === undefined) throw new Error('config telegram.bots has no bot, so the QA world has no fake token');
    const hook = await fetch(`${fake.url}/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `${apiUrl()}/tg/bots/${BOT_ID}`, secret_token: webhookSecret(projectConfig.modules.telegram.webhook.secret, BOT_ID) }),
    });
    if (hook.status !== 200) throw new Error(`setWebhook on the fake Bot API answered ${hook.status}: ${await hook.text()}`);

    const dev = { configFile: false as const, logLevel: 'silent' as const, server: { host: '127.0.0.1', port: 0 } };
    web = await createServer(mergeConfig(webConfig, { ...dev, root: CLIENT }));
    await web.listen();
    mini = await createServer(mergeConfig(miniDevConfig({ qaApi: apiUrl(), botToken: token, telegramSdk: false }), dev));
    await mini.listen();
    sections = { ...sections, qa: { ...qaSection(), baseUrls: { web: apiUrl(), miniapp: urlOf(mini), bot: fake.url } } };

    // The pass, then the report: the session run, then report update and report check.
    // The preset restores the env before each test, and HOME is the worker temp folder, so the video
    // leg finds the ffmpeg of Playwright only when the browsers path is set again here.
    vi.stubEnv('PLAYWRIGHT_BROWSERS_PATH', BROWSERS_PATH);
    session = await qaRun(['session', 'run', join(work, `${SLUG}.shots.json`)], { targets: { playwright: playwright() } });
    await writeFile(
      report(),
      [
        '# QA: Playground QA pass',
        '',
        'Date: 2026-11-12',
        'Status: planned',
        `Spec: ${SPEC}`,
        'Legs: none ran',
        'Coverage: 0 row legs',
        '',
        '## 1 What this run covered',
        '',
        'The account page for two personas, the Mini App persona launch and the bot /start command.',
        '',
        '## 2 What the code claims',
        '',
        'A persona signs in on the web, in the Mini App and in the fake Telegram chat.',
        '',
        '## 3 What was seen',
        '',
        '## 4 Findings',
        '',
        'None.',
        '',
        '## 5 Not covered',
        '',
        '## 6 How to retest',
        '',
        'Run the playground test apps/client/tests/integration/qa-pass.test.mts.',
        '',
      ].join('\n'),
    );
    update = await qaRun(['report', 'update', report()]);
    check = await qaRun(['report', 'check', report()]);
  });

  afterAll(async () => {
    stop.abort();
    await api;
    await web?.close();
    await mini?.close();
  });

  it('lw qa session run passes every row and records the evidence of 2.11.1', async () => {
    expect({ value: session.code, detail: [...session.out, ...session.err].join('\n') }).toMatchObject({ value: 0 });
    expect(session.out.at(-1)).toContain('4 row and leg pairs: 4 passed, 0 failed');

    const kinds = new Map<string, Set<string>>();
    for (const e of await ledger(work, SLUG)) {
      expect(e).toMatchObject({ provenance: 'live', target: 'playwright', attempt: 1 });
      kinds.set(`${e.row}@${e.leg}`, (kinds.get(`${e.row}@${e.leg}`) ?? new Set()).add(e.kind));
    }
    const sorted = (key: string) => [...(kinds.get(key) ?? [])].sort();
    expect(sorted('profile.member@desktop')).toEqual(['log', 'screenshot', 'trace']);
    expect(sorted('profile.newcomer@mobile-web')).toEqual(['log', 'screenshot', 'trace']);
    expect(sorted('mini.member@miniapp')).toEqual(['log', 'screenshot', 'trace']);
    expect(sorted('bot.start@telegram-fake')).toEqual(['log', 'screenshot', 'step', 'trace', 'video']);
  });

  it('the bot answered /start and the Help button of the member through the fake Bot API', async () => {
    const replies = () => fake.api.callsOf('sendMessage').filter((c) => String(c['chat_id']) === String(qaTelegramId('member')));
    // The row clicked Help, which the welcome reply carries, so the welcome reply came first.
    expect(replies()[0]?.['text']).toBe(WELCOME);
    expect(fake.api.callsOf('answerCallbackQuery')).toHaveLength(1);
    // The Help tap moves to the help screen, so the router edits the welcome message to the help
    // text. The row does not wait for the edit.
    const edits = () => fake.api.callsOf('editMessageText').filter((c) => String(c['chat_id']) === String(qaTelegramId('member')));
    await vi.waitFor(() => expect(edits().map((r) => String(r['text']))).toContainEqual(expect.stringContaining('/start opens the bot.')));
  });

  it('lw qa report update writes Status: passed, and lw qa report check exits 0', async () => {
    expect({ value: update.code, detail: update.err.join('\n') }).toMatchObject({ value: 0 });
    // No finding in section 4 and every planned row leg live, so the score is 100 and the confidence 100%.
    expect(update.out).toEqual([`lw qa report update: ${report()} Status: passed, score 100 of 100, confidence 100%`]);
    expect({ value: check.code, detail: check.err.join('\n') }).toMatchObject({ value: 0 });
    expect(await readFile(report(), 'utf8')).toMatch(/^Status: passed$/m);
  });

  /** A copy of the report folder, for one negative check. */
  async function copyOf(): Promise<string> {
    const dir = await mkdtemp(join(PLAYGROUND, '.lw', 'qa-copy-'));
    await cp(work, dir, { recursive: true });
    return dir;
  }

  async function checkOf(dir: string): Promise<{ code: number; err: string[] }> {
    const c = cli();
    const code = await qaCommand.run(['report', 'check', join(dir, `${SLUG}.md`)], c.opts);
    await rm(dir, { recursive: true, force: true });
    return { code, err: c.err };
  }

  it('a deleted asset fails the check and names the row and the leg', async () => {
    const dir = await copyOf();
    await rm(join(dir, 'assets', SLUG, 'miniapp-mini.member.png'));
    const { code, err } = await checkOf(dir);
    expect(code).toBe(1);
    expect({ value: err.some((l) => l.includes('miniapp-mini.member.png') && l.includes('mini.member') && l.includes('miniapp')), detail: err.join('\n') }).toMatchObject({ value: true });
  });

  it('one changed character inside the generated block fails the check', async () => {
    const dir = await copyOf();
    const md = join(dir, `${SLUG}.md`);
    const lines = (await readFile(md, 'utf8')).split('\n');
    const at = lines.findIndex((l, i) => i > lines.indexOf('<!-- qa:evidence:start -->') && l.includes('Expect:'));
    expect(at).toBeGreaterThan(0);
    lines[at] = (lines[at] as string).replace('Expect:', 'Expect;');
    await writeFile(md, lines.join('\n'));
    const { code, err } = await checkOf(dir);
    expect(code).toBe(1);
    expect({ value: err.some((l) => l.includes('block-edited')), detail: err.join('\n') }).toMatchObject({ value: true });
  });

  it('Status: passed with one unrun leg fails the check', async () => {
    const dir = await copyOf();
    const plan = join(dir, `${SLUG}.shots.json`);
    const manifest = JSON.parse(await readFile(plan, 'utf8')) as { shots: Array<{ id: string; legs: string[] }> };
    manifest.shots.find((s) => s.id === 'profile.newcomer')?.legs.push('desktop');
    await writeFile(plan, JSON.stringify(manifest, null, 2));
    const { code, err } = await checkOf(dir);
    expect(code).toBe(1);
    expect({ value: err.some((l) => l.includes('status: Status: passed differs from the computed status partial')), detail: err.join('\n') }).toMatchObject({ value: true });
    expect({ value: err.some((l) => l.includes('row profile.newcomer on leg desktop has no ledger evidence')), detail: err.join('\n') }).toMatchObject({ value: true });
  });

  it('the Mini App launch of ?qa= signs the persona in and removes ?qa= before the app runs', async () => {
    const leg = { name: 'miniapp', surface: 'miniapp' as const, target: 'playwright', browser: 'chromium' as const, descriptor: 'Pixel 7' };
    const outDir = await mkdtemp(join(PLAYGROUND, '.lw', 'qa-r8-'));
    const session = await playwright().open({ leg, baseUrl: urlOf(mini), persona: 'member', outDir });
    try {
      await session.navigate('/');
      await session.settle({ selector: 'role=heading[name="Playground Mini App"]' });
      const seen = (await session.evaluate?.('({ search: location.search, hash: location.hash.includes("tgWebAppData="), boot: window.__lwQaPersona })')) as {
        search: string;
        hash: boolean;
        boot: { persona: string; stripped: boolean };
      };
      expect(seen).toMatchObject({ search: '', hash: true, boot: { persona: 'member', stripped: true } });
      const user = JSON.parse(new URLSearchParams(new URLSearchParams((await session.evaluate?.('location.hash.slice(1)')) as string).get('tgWebAppData') ?? '').get('user') ?? '{}') as { id?: number };
      expect(user.id).toBe(qaTelegramId('member'));
    } finally {
      await session.close();
      await rm(outDir, { recursive: true, force: true });
    }
  });

  it('lw qa states run mounts each member of NotesState at /__states with provenance mounted', async () => {
    const qa = qaConfig.parse(qaSection());
    const states = createStatesCommand({ targets: createTargetRegistry(qa, { playwright: playwright() }) });
    const c = cli();
    const code = await states.run(['run', '--base', urlOf(web), '--slug', 'states'], c.opts);
    expect({ value: code, detail: [...c.out, ...c.err].join('\n') }).toMatchObject({ value: 0 });
    const entries = await ledger(work, 'states');
    expect(entries.length).toBeGreaterThanOrEqual(3);
    expect(new Set(entries.map((e) => e.provenance))).toEqual(new Set(['mounted']));
    expect(new Set(entries.map((e) => e.row)).size).toBe(3);
  });
  describe('an issue pass from a fake intake issue', () => {
    const ISSUE = 'tg-playground-qa-2';
    const ISSUE_SLUG = '2026-11-12-playground-issue';
    const issueDir = join(PLAYGROUND, '.lw', 'qa', 'intake', ISSUE);
    const issueReport = () => join(work, `${ISSUE_SLUG}.md`);
    let link = '';
    let runCode = -1;
    let runOut: string[] = [];
    let updateCode = -1;
    let updateOut: string[] = [];

    beforeAll(async () => {
      const issue = await writeIssue(PLAYGROUND, {
        id: ISSUE,
        source: 'telegram',
        ref: 'chat -1001 message 3',
        title: 'The profile page looks wrong',
        reportedAt: '2026-11-12T09:00:00Z',
        reporter: 'QA reporter',
        text: 'The profile page on my laptop does not look right.',
        thread: [],
        media: [{ from: 'tg:-1001/3', kind: 'image', mime: 'image/png', name: 'profile.png', data: patternPng(64, 40) }],
      });
      link = relative(work, join(issueDir, issue.attachments[0]?.path as string));
      await cp(join(PLAYGROUND, 'qa', `${ISSUE_SLUG}.shots.json`), join(work, `${ISSUE_SLUG}.shots.json`));

      // The steps that every test of this block checks: the session run and the report update.
      const run = cli({ targets: { playwright: playwright() } });
      runCode = await qaCommand.run(['session', 'run', join(work, `${ISSUE_SLUG}.shots.json`)], run.opts);
      runOut = [...run.out, ...run.err];
      await writeFile(
        issueReport(),
        [
          '# QA: Playground issue pass',
          '',
          'Date: 2026-11-12',
          'Status: planned',
          `Issues: ${ISSUE}`,
          'Legs: none ran',
          'Coverage: 0 row legs',
          '',
          '## 1 What this run covered',
          '',
          `The account page that issue ${ISSUE} names.`,
          '',
          '## 2 What the code claims',
          '',
          'The account page opens for a signed-in member.',
          '',
          '## 3 What was seen',
          '',
          '## 4 Findings',
          '',
          '## 5 Not covered',
          '',
          '## 6 How to retest',
          '',
          'Run the playground test apps/client/tests/integration/qa-pass.test.mts.',
          '',
        ].join('\n'),
      );
      const update = cli();
      updateCode = await qaCommand.run(['report', 'update', issueReport()], update.opts);
      updateOut = [...update.out, ...update.err];
    });

    afterAll(async () => {
      await rm(issueDir, { recursive: true, force: true });
    });

    /** The report of the issue pass with a section 4. */
    async function writeIssueReport(findings: string[]): Promise<void> {
      const text = await readFile(issueReport(), 'utf8');
      await writeFile(issueReport(), text.replace(/## 4 Findings\n[\s\S]*?\n## 5 /, `## 4 Findings\n\n${findings.join('\n')}\n\n## 5 `));
    }

    it('lw qa session run records the row whose source is the issue', async () => {
      expect({ value: runCode, detail: runOut.join('\n') }).toMatchObject({ value: 0 });
      expect(runOut.some((l) => l.includes('1 row and leg pairs: 1 passed, 0 failed'))).toBe(true);
      expect((await ledger(work, ISSUE_SLUG)).map((e) => `${e.row}@${e.leg}:${e.kind}`).sort()).toEqual(
        ['profile.issue@desktop:log', 'profile.issue@desktop:screenshot', 'profile.issue@desktop:trace'],
      );
    });

    it('lw qa report update writes Status: passed for the issue pass', () => {
      expect({ value: updateCode, detail: updateOut.join('\n') }).toMatchObject({ value: 0 });
      expect(updateOut).toEqual([`lw qa report update: ${issueReport()} Status: passed, score 100 of 100, confidence 100%`]);
    });

    it('lw qa report check exits 0 with the statement and the reporter media link in section 4', async () => {
      await writeIssueReport([`- issue ${ISSUE}: NOT REPRODUCED`, '', 'The account page opens as the plan expects.', '', `[reporter screenshot](${link})`]);
      const check = cli();
      expect({ value: await qaCommand.run(['report', 'check', issueReport()], check.opts), detail: check.err.join('\n') }).toMatchObject({ value: 0 });
    });

    it('lw qa report check exits 1 with issue-statement when section 4 has no statement', async () => {
      await writeIssueReport([`[reporter screenshot](${link})`]);
      const check = cli();
      expect(await qaCommand.run(['report', 'check', issueReport()], check.opts)).toBe(1);
      expect(check.err.slice(1).map((l) => l.trim().split(':')[0])).toEqual(['issue-statement']);
    });
  });
});

describe('issues as QA input', () => {
  const id = 'tg-playground-qa-1';
  const dir = join(PLAYGROUND, '.lw', 'qa', 'intake', id);
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('lw qa session resolve --issue gives the row seed of a fake intake issue', async () => {
    await mkdir(dir, { recursive: true });
    const issue = {
      id,
      source: 'telegram',
      ref: 'chat -1001 messages 1..2',
      title: 'The bot does not answer /start',
      reportedAt: '2026-11-12T08:00:00Z',
      reporter: 'QA reporter',
      text: 'I send /start to the bot in Telegram on my phone and nothing comes back.',
      thread: [{ at: '2026-11-12T08:01:00Z', author: 'QA reporter', text: 'Same on the desktop app.' }],
      attachments: [{ kind: 'image', path: 'assets/chat.png', sha256: '0'.repeat(64), bytes: 10, mime: 'image/png', from: 'telegram:1' }],
      skipped: [],
    };
    await writeFile(join(dir, 'issue.json'), JSON.stringify(issue, null, 2));
    const c = cli();
    expect({ value: await qaCommand.run(['session', 'resolve', '--issue', id], c.opts), detail: c.err.join('\n') }).toMatchObject({ value: 0 });
    const { issues } = JSON.parse(c.out.join('\n')) as { issues: Array<{ issue: string; claim: string; source: string; reference: unknown[]; legs: Array<{ leg: string }> }> };
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ issue: id, claim: issue.text, source: `issue:${id}`, reference: [{ kind: 'image', path: `.lw/qa/intake/${id}/assets/chat.png` }] });
    expect(issues[0]?.legs.map((l) => l.leg).sort()).toEqual(['desktop', 'miniapp', 'mobile-web', 'telegram-fake']);
  });
});
