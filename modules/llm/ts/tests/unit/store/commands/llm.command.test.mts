// `lw llm prices`, `lw llm probe` and `lw llm prompts`.
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from '@launchwrighthq/db';
import { afterEach, describe, expect, it } from 'vitest';
import { llmCommand, type LlmCommandOptions } from '../../../../src/store/commands/llm.command.mts';
import { createLlmTestDb } from '../../../../src/store/testing/index.mts';
import { loadExchanges, replay } from '../../../../src/testing/index.mts';

const http = (name: string) => loadExchanges(fileURLToPath(new URL(`../../../../../fixtures/http/${name}.json`, import.meta.url)));
const PROMPTS = fileURLToPath(new URL('../../../../../fixtures/prompts', import.meta.url));

function opts(extra: Partial<LlmCommandOptions> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, opts: { cwd: '/tmp', out: (l: string) => void out.push(l), err: (l: string) => void err.push(l), ...extra } satisfies LlmCommandOptions };
}

describe('lw llm prices', () => {
  let db: Db | undefined;
  afterEach(async () => {
    await db?.close();
    db = undefined;
  });

  it('sets a rate and lists it; the database stays open for the next command', async () => {
    db = await createLlmTestDb();
    const open = db;
    const keep = { connect: async (): Promise<Db> => Object.assign(Object.create(open) as Db, { close: async () => undefined }) };
    const set = opts(keep);
    expect(await llmCommand.run(['prices', 'set', 'anthropic', 'claude-opus-5-5', '--input', '4', '--output', '20', '--cache-read', '0.4', '--from', '2026-10-01T00:00:00Z', '--source', 'pricing page'], set.opts)).toBe(0);
    expect(set.out).toEqual(['set anthropic claude-opus-5-5 from 2026-10-01T00:00:00.000Z']);
    const list = opts(keep);
    expect(await llmCommand.run(['prices', 'list'], list.opts)).toBe(0);
    expect(list.out[1]).toBe('anthropic\tclaude-opus-5-5\t2026-10-01T00:00:00.000Z\t4\t20\t0.4\t-\t-\t-\t-\tpricing page');
    const bad = opts(keep);
    expect(await llmCommand.run(['prices', 'set', 'anthropic', 'x', '--input', 'cheap'], bad.opts)).toBe(1);
    expect(bad.err[0]).toContain('needs a number');
    expect(await llmCommand.run(['prices', 'set', 'anthropic', 'x'], opts(keep).opts)).toBe(2);
  });
});

describe('lw llm probe', () => {
  it('lists models, probes schema enforcement, and reports a chain with a missing profile', async () => {
    const r = opts({
      fetch: replay([...http('anthropic').map((e) => ({ ...e, match: { ...e.match, host: 'api.anthropic.com' } })), ...http('openai')]).fetch,
      keys: async () => 'test-key',
      config: {
        llm: {
          profiles: {
            anthropic: { driver: 'anthropic', keyRef: 'ANTHROPIC_KEY', defaultModel: 'claude-sonnet-5-5' },
            openai: { driver: 'openai', keyRef: 'OPENAI_KEY', defaultModel: 'gpt-4-legacy' },
          },
          tasks: { summarize: 'anthropic|ghost' },
        },
      },
    });
    expect(await llmCommand.run(['probe'], r.opts)).toBe(1);
    expect(r.out).toEqual([
      'profile anthropic (anthropic): 2 models, default model listed; schema enforced',
      'profile openai (openai): 3 models, default model NOT listed; schema enforced',
      'chain llm.tasks.summarize: chain "anthropic|ghost" names profile "ghost", which is not configured (configured: anthropic, openai)',
    ]);
  });
});

describe('lw llm prompts', () => {
  it('lists the calls and checks the folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-prompts-'));
    cpSync(join(PROMPTS, 'demo'), join(dir, 'demo'), { recursive: true });
    const list = opts({ config: { llm: { prompts: { dir } } } });
    expect(await llmCommand.run(['prompts', 'list'], list.opts)).toBe(0);
    expect(list.out.map((l) => l.split('\t')[0])).toEqual(['demo/answer', 'demo/greet', 'demo/remember']);
    const check = opts({ config: { llm: { prompts: { dir } } } });
    expect(await llmCommand.run(['prompts', 'check'], check.opts)).toBe(0);
    const bad = opts({ config: { llm: { prompts: { dir: PROMPTS } } } });
    expect(await llmCommand.run(['prompts', 'check'], bad.opts)).toBe(1);
    expect(bad.out.some((l) => l.startsWith('bad/macro.prompt'))).toBe(true);
  });

  it('walks prompts.dir and the folder of each app in prompts.dirs', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'lw-prompts-'));
    cpSync(join(PROMPTS, 'demo'), join(cwd, 'shared', 'demo'), { recursive: true });
    cpSync(join(PROMPTS, 'demo'), join(cwd, 'bot-prompts', 'demo'), { recursive: true, filter: (src) => !src.endsWith('remember.prompt') });
    const config = { llm: { prompts: { dir: 'shared', dirs: { bot: 'bot-prompts' } } } };
    const list = opts({ cwd, config });
    expect(await llmCommand.run(['prompts', 'list'], list.opts)).toBe(0);
    expect(list.out.map((l) => l.split('\t')[0])).toEqual(['demo/answer', 'demo/greet', 'demo/remember', 'bot: demo/answer', 'bot: demo/greet']);
    const check = opts({ cwd, config });
    expect(await llmCommand.run(['prompts', 'check'], check.opts)).toBe(0);
    expect(check.out).toEqual(['13 prompt files checked, no faults']);
    const bad = opts({ cwd, config: { llm: { prompts: { dirs: { bot: PROMPTS } } } } });
    expect(await llmCommand.run(['prompts', 'check'], bad.opts)).toBe(1);
    expect(bad.out.some((l) => l.startsWith('bot: bad/macro.prompt'))).toBe(true);
  });

  it('prints the usage for an unknown command', async () => {
    const r = opts();
    expect(await llmCommand.run(['nope'], r.opts)).toBe(2);
    expect(r.err[0]).toMatch(/^usage: lw llm prices list/);
  });
});
