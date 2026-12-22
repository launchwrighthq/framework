// llmProvider on a real app: boot checks, the DB ledger, keys from the secrets store, prices and overrides.
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, dbProvider } from '@launchwrighthq/db';
import { BootError, createApp, jsonLogger, parseProjectConfig } from '@launchwrighthq/kernel';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type DbLedger, LLM, LLM_LEDGER, LLM_PRICES, LLM_PROMPT_OVERRIDES, llmProvider } from '../../../src/store/index.mts';
import { createLlmTables } from '../../../src/store/testing/index.mts';

const quiet = jsonLogger({ write: () => undefined });
const PROMPTS = fileURLToPath(new URL('../../../../fixtures/prompts', import.meta.url));

const PROJECT = parseProjectConfig({
  modules: { db: {}, cache: {}, secrets: {}, llm: {} },
  apps: {
    api: { runtime: 'node', modules: ['db', 'cache', 'secrets', 'llm'], processes: { web: { command: 'w' } } },
    bot: { runtime: 'node', modules: ['db', 'cache', 'secrets', 'llm'], processes: { worker: { command: 'w' } } },
  },
});

function app(llm: Record<string, unknown>, extra: Record<string, unknown> = {}, name?: string) {
  return createApp({
    ...(name === undefined ? {} : { app: name, project: PROJECT }),
    providers: [dbProvider, cacheProvider, secretsProvider, llmProvider],
    config: { db: { driver: 'pglite' }, secrets: { default: 'fake', drivers: { fake: { values: { OPENAI_KEY: 'sk-test' } } } }, cache: { default: 'fake' }, llm, ...extra },
    env: 'production',
    logger: quiet,
  });
}

async function bootError(a: ReturnType<typeof app>): Promise<BootError> {
  const err = await a.boot().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('llmProvider', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fails boot with BootError that names a missing baseUrl and the env file', async () => {
    const err = await bootError(app({ profiles: { local: { driver: 'openai-compatible', defaultModel: 'qwen' } } }));
    expect(err.message).toContain('llm.profiles.local.baseUrl');
    expect(err.message).toContain('.env.production');
    expect(err.context).toMatchObject({ module: 'llm', key: 'llm.profiles.local.baseUrl' });
  });

  it('fails boot on a task chain that names an unknown profile', async () => {
    const err = await bootError(app({ profiles: { a: { driver: 'fake', defaultModel: 'm' } }, tasks: { summarize: 'a|missing' } }));
    expect(err.context).toMatchObject({ key: 'llm.tasks.summarize' });
    expect(err.message).toContain('profile "missing"');
  });

  it('fails at createApp on a bad config value with the key named', () => {
    expect(() => app({ profiles: { a: { driver: 'fake', timeoutMs: -1 } } })).toThrow(/llm\.profiles\.a\.timeoutMs/);
  });

  it('fails boot on a prompt folder that does not exist or holds a bad file', async () => {
    expect((await bootError(app({ prompts: { dir: '/nonexistent/prompts' } }))).context).toMatchObject({ key: 'llm.prompts.dir' });
    expect((await bootError(app({ prompts: { dir: PROMPTS } }))).message).toContain('bad/');
  });

  it('boots, reads the key from secrets, and writes a ledger row per attempt to llm_calls', async () => {
    const a = app({
      profiles: { primary: { driver: 'fake', defaultModel: 'fake-small', keyRef: 'OPENAI_KEY', maxInflight: 2 }, backup: { driver: 'fake', defaultModel: 'fake-large' } },
      tasks: { summarize: 'primary|backup' },
    });
    await a.boot();
    await createLlmTables(a.get(DB));
    await a.get(LLM_PRICES).set({ driver: 'fake', model: '*', inputUsdPerMtok: 1, outputUsdPerMtok: 2, effectiveFrom: new Date('2026-01-01T00:00:00Z') });
    const llm = a.get(LLM);
    const failed = await llm.chat('summarize', { messages: [{ role: 'user', content: '[case:status-401] Hello.' }] }, { actor: 'user:7' }).catch((e: unknown) => e);
    expect(failed).toMatchObject({ code: 'llm.chain.failed', kind: 'auth' });
    expect(llm.chatDriver('primary')).toBeDefined();
    const ok = await llm.chat('summarize', { messages: [{ role: 'user', content: 'Hello.' }] });
    expect(ok.route.profile).toBe('primary');
    const rows = await (a.get(LLM_LEDGER) as DbLedger).recent();
    expect(rows.map((row) => `${row.profile}:${row.status}:${row.errorKind ?? '-'}:${row.actor ?? '-'}`).sort()).toEqual(['backup:error:auth:user:7', 'primary:error:auth:user:7', 'primary:ok:-:-']);
    const okRow = rows.find((row) => row.status === 'ok' && row.profile === 'primary');
    expect(okRow).toMatchObject({ task: 'summarize', driver: 'fake', model: 'fake-small', status: 'ok' });
    expect(Number(okRow?.costUsd)).toBeGreaterThan(0);
    await a.shutdown();
  });

  it('reads a relative prompt folder from the project root when the process runs in a folder of the project', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lw-prompts-root-'));
    writeFileSync(join(root, 'launchwright.config.ts'), 'export default {};\n');
    cpSync(join(PROMPTS, 'demo'), join(root, 'prompts', 'demo'), { recursive: true });
    mkdirSync(join(root, 'apps', 'api'), { recursive: true });
    vi.spyOn(process, 'cwd').mockReturnValue(join(root, 'apps', 'api'));
    const a = app({ prompts: { dir: 'prompts' } });
    await a.boot();
    expect((await a.get(LLM).library()).names()).toEqual(['demo/answer', 'demo/greet', 'demo/remember']);
    await a.shutdown();
  });

  it('reads the prompts.dirs entry of the running app, and prompts.dir in every other app', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-prompts-'));
    const own = mkdtempSync(join(tmpdir(), 'lw-prompts-bot-'));
    cpSync(join(PROMPTS, 'demo'), join(dir, 'demo'), { recursive: true });
    cpSync(join(PROMPTS, 'demo'), join(own, 'demo'), { recursive: true, filter: (src) => !src.endsWith('remember.prompt') });
    const names = async (name: string) => {
      const a = app({ prompts: { dir, dirs: { bot: own } } }, {}, name);
      await a.boot();
      const found = (await a.get(LLM).library()).names();
      await a.shutdown();
      return found;
    };
    expect(await names('bot.worker')).toEqual(['demo/answer', 'demo/greet']);
    expect(await names('api')).toEqual(['demo/answer', 'demo/greet', 'demo/remember']);
    const missing = await bootError(app({ prompts: { dirs: { bot: '/nonexistent/prompts' } } }, {}, 'bot'));
    expect(missing.context).toMatchObject({ key: 'llm.prompts.dirs.bot' });
  });

  it('applies prompt overrides from llm_prompts when prompts.overrides is on', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-prompts-'));
    cpSync(join(PROMPTS, 'demo'), join(dir, 'demo'), { recursive: true });
    const a = app({ profiles: { a: { driver: 'fake', defaultModel: 'm' } }, tasks: { 'text.small': 'a' }, prompts: { dir, overrides: true, cacheMs: 0 } });
    await a.boot();
    await createLlmTables(a.get(DB));
    const llm = a.get(LLM);
    const before = await llm.prompt('demo/greet', { name: 'Ann', mood: 'flat', items: [] });
    const store = a.get(LLM_PROMPT_OVERRIDES);
    const published: unknown[] = [];
    a.events.on({ name: 'llm.prompt_published' }, (payload) => void published.push(payload));
    const lib = await llm.library();
    const tail = lib.text('demo/_tail.prompt').replace('Bye', 'Ciao');
    await store.put(lib, 'demo/_tail.prompt', tail);
    await expect(store.put(lib, 'demo/_tail.prompt', 'no frontmatter')).rejects.toThrow(/breaks the format/);
    const after = await llm.prompt('demo/greet', { name: 'Ann', mood: 'flat', items: [] });
    expect(after.hash).not.toBe(before.hash);
    expect(after.messages.at(-1)?.content).toBe('\nCiao, Ann.');
    expect((await store.list()).map((o) => [o.path, o.version])).toEqual([['demo/_tail.prompt', 1]]);
    expect(published).toEqual([{ path: 'demo/_tail.prompt', version: 1 }]);
    await a.shutdown();
  });
});
