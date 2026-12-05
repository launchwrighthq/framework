import { UsageError } from '@launchwrighthq/kernel/args';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { describe, expect, it } from 'vitest';
import { labCtx } from '../../../src/commands/lab-context.mts';
import { inProject, keyRefs, runFlags, runRun, runSettings } from '../../../src/commands/lab-run.mts';
import { labProject, makeMeta } from '../../support/lab-project.mts';

const LLM = {
  profiles: { openai: { driver: 'openai', keyRef: 'LLM_OPENAI_API_KEY' }, fake: { driver: 'fake' } },
  ledger: { enabled: true },
  prompts: { dir: 'apps/ai/prompts', overrides: true },
};

function opts(config: Record<string, unknown>, envValues: Record<string, string> = {}) {
  const err: string[] = [];
  return { err, value: { cwd: '/project', out: () => undefined, err: (l: string) => void err.push(l), config, envValues } };
}

describe('keyRefs', () => {
  it('finds each keyRef string at any depth', () => {
    expect(keyRefs({ a: [{ keyRef: 'K1' }], b: { c: { keyRef: 'K2', other: 'x' } }, keyRef: 3 })).toEqual(['K1', 'K2']);
  });
});

describe('runSettings', () => {
  it('turns the llm ledger and prompt overrides off and passes the keys the env file holds', () => {
    const settings = runSettings(labCtx(opts({ llm: LLM }, { LLM_OPENAI_API_KEY: 'sk-test', OTHER_KEY: 'unused' }).value));
    expect(settings.llm).toMatchObject({ ledger: { enabled: false }, prompts: { dir: 'apps/ai/prompts', overrides: false }, profiles: LLM.profiles });
    expect(settings.keys).toEqual({ LLM_OPENAI_API_KEY: 'sk-test' });
    expect(settings.lab).toMatchObject({ maxFileBytes: 5_000_000 });
  });

  it('gives section lab alone in a project without llm', () => {
    expect(Object.keys(runSettings(labCtx(opts({}).value)))).toEqual(['lab']);
  });
});

describe('runFlags', () => {
  it('reads every flag of a run', () => {
    const flags = runFlags({ 'max-usd': '0.10', concurrency: '1,8,32', baseline: '20261124-1530-abc12345' }, new Set(['dry-run', 'allow-network', 'rent']));
    expect(flags).toEqual({ dryRun: true, allowNetwork: true, rent: true, maxUsd: 0.1, concurrency: [1, 8, 32], baseline: '20261124-1530-abc12345' });
  });

  it('refuses a value that is not a number', () => {
    expect(() => runFlags({ 'max-usd': 'ten' }, new Set())).toThrow(UsageError);
    expect(() => runFlags({ concurrency: '1,,8' }, new Set())).toThrow('--concurrency  is not a number');
  });
});

describe('runRun', () => {
  it('refuses --allow-network without --max-usd before any unit runs', async () => {
    const root = await labProject({ 'lab/reply/meta.json': makeMeta({ type: 'model', scorer: 'exact' }) });
    const run = opts({});
    await expect(runRun(['reply', '--allow-network'], { ...run.value, cwd: root })).rejects.toThrow('--allow-network and --rent need --max-usd <n>');
  });

  it('reads the input.json keys of a data run through the storage reader it gets', async () => {
    // The reader gives other bytes than the sha256 names, so the run stops at the hash check.
    const root = await labProject({
      'lab/rank/meta.json': makeMeta(),
      'lab/rank/input.json': { 'events.json': { key: 'lab/events.json', sha256: sha256('[]') } },
      'lab/rank/variants/current.mts': '',
      'lab/rank/variants/a.mts': '',
    });
    const keys: string[] = [];
    const readStorage = async (key: string): Promise<Uint8Array> => {
      keys.push(key);
      return Buffer.from('[1]');
    };
    await expect(runRun(['rank'], { ...opts({}).value, cwd: root, readStorage })).rejects.toMatchObject({ code: 'lab.input.hash' });
    expect(keys).toEqual(['lab/events.json']);
  });
});

describe('inProject', () => {
  it('runs lw-lab in the project and points it at the lab folder of --root', async () => {
    const calls: Array<{ args: string[]; cwd: string }> = [];
    const spawn = inProject('/project', '/elsewhere', async (_command, args, o) => {
      calls.push({ args, cwd: o.cwd });
      return 0;
    });
    await spawn('uv', ['run', 'lw-lab', 'run', 'reply'], { cwd: '/elsewhere', stdin: '{}', onLine: () => undefined, onErrLine: () => undefined });
    expect(calls).toEqual([{ args: ['run', 'lw-lab', 'run', 'reply', '--root', '/elsewhere'], cwd: '/project' }]);
  });
});
