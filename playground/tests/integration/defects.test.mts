// Each defect that the lint configs name has a check that fails on the bad pattern. Every case below runs
// its check against a bad fixture and expects a refusal, then against the good form where one
// exists. The contract case (`lw contract --check` fails after a schema edit) is in cli.test.mts.
// The Codex hook trust and prompt-directive cases are the harness self-test.
import { spawnSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DB } from '@launchwrighthq/db';
import { isPortFree } from '@launchwrighthq/dev';
import { LLM, LLM_PRICES, llmCalls } from '@launchwrighthq/llm/store';
import { asc } from 'drizzle-orm';
import { ESLint } from 'eslint';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { type Booted, bootPlayground, lw, PLAYGROUND, REPO } from '../support/playground.mts';

const scratch: string[] = [];
const open: Booted[] = [];
afterEach(async () => {
  for (const b of open.splice(0)) await b.app.shutdown();
});
afterAll(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

function run(bin: string, args: string[], opts: { cwd?: string; input?: string } = {}): { status: number; out: string } {
  const result = spawnSync(bin, args, { cwd: opts.cwd ?? REPO, input: opts.input, encoding: 'utf8', timeout: 120_000 });
  if (result.error) throw result.error;
  return { status: result.status ?? 1, out: result.stdout + result.stderr };
}

function git(cwd: string, ...args: string[]): void {
  const r = run('git', args, { cwd });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.out}`);
}

let linter: Promise<{ eslint: ESLint; formatter: ESLint.LoadedFormatter }> | undefined;

/**
 * ESLint of the repo config on `code`, as if it were the file `file` (relative to the repo), with
 * the exit status and the output of the `eslint` binary. One ESLint instance serves every call, so
 * the repo config loads once per file and not once per call.
 */
async function eslint(code: string, file: string): Promise<{ status: number; out: string }> {
  linter ??= (async () => {
    const instance = new ESLint({ cwd: REPO });
    return { eslint: instance, formatter: await instance.loadFormatter('stylish') };
  })();
  const { eslint: instance, formatter } = await linter;
  const results = await instance.lintText(code, { filePath: join(REPO, file) });
  return { status: results.some((r) => r.errorCount > 0 || r.fatalErrorCount > 0) ? 1 : 0, out: await formatter.format(results) };
}

describe('defects of spec 2.23', () => {
  it('lw doctor warns on terraform state and tfvars that git does not ignore', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'lw-r15-')));
    scratch.push(base);
    expect(lw(['new', 'infra', '--modules', 'http', '--no-install'], base).status).toBe(0);
    const root = join(base, 'infra');
    git(root, 'init', '-q');
    await writeFile(join(root, 'terraform.tfstate'), '{}');
    await writeFile(join(root, 'prod.tfvars'), 'x = 1\n');
    // The skeleton .gitignore covers both names, so doctor is quiet.
    expect(lw(['doctor'], root).stdout).toContain('stray files ok:');
    // The bad fixture: a project whose .gitignore lost those lines.
    await writeFile(join(root, '.gitignore'), 'node_modules/\n');
    const doctor = lw(['doctor'], root);
    expect(doctor.stdout).toMatch(/stray files warn: .*terraform\.tfstate/);
    expect(doctor.stdout).toContain('prod.tfvars');
  });

  it('the harness guard refuses a .env backup in the tree', () => {
    const hook = join(PLAYGROUND, '.claude/agent-harness/hooks/deny-env-reads.py');
    const payload = (command: string): string => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: PLAYGROUND });
    const bad = run('python3', [hook, 'PreToolUse'], { input: payload('cp .env.staging .env.staging.bak') });
    expect(bad.status, bad.out).toBe(0);
    expect(JSON.parse(bad.out)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('credential backup') } });
    const good = run('python3', [hook, 'PreToolUse'], { input: payload('lw env check staging') });
    expect(good.out).toBe('');
  });

  it('the lint rule refuses === on a signature', async () => {
    const bad = await eslint("export function verify(signature: string, expected: string): boolean {\n  return signature === expected;\n}\n", 'playground/apps/api/src/domain/verify.mts');
    expect(bad.status).toBe(1);
    expect(bad.out).toContain('Compare a signature, hmac, token or digest with safeEqual');
    const good = await eslint("import { safeEqual } from '@launchwrighthq/kernel';\nexport function verify(signature: string, expected: string): boolean {\n  return safeEqual(signature, expected);\n}\n", 'playground/apps/api/src/domain/verify.mts');
    expect(good.status, good.out).toBe(0);
  });

  it('eslint and ruff refuse an empty catch', async () => {
    const ts = await eslint('export function load(f: () => void): void {\n  try {\n    f();\n  } catch {}\n}\n', 'playground/apps/api/src/domain/load.mts');
    expect(ts.status).toBe(1);
    expect(ts.out).toContain('no-empty');
    const py = run('uv', ['run', '--no-sync', 'ruff', 'check', '--no-cache', '--stdin-filename', join(REPO, 'playground/apps/ai/load.py'), '-'], {
      input: 'def load(f):\n    try:\n        f()\n    except Exception:\n        pass\n',
    });
    expect(py.status).toBe(1);
    expect(py.out).toContain('S110');
    expect(py.out).toContain('BLE001');
  });

  it('eslint and ruff refuse a catch that returns a default with no rethrow', async () => {
    const file = 'playground/apps/api/src/domain/load.mts';
    const swallowed = [
      'export function load(f: () => string): string | null {\n  try {\n    return f();\n  } catch (e) {\n    console.log(e);\n    return null;\n  }\n}\n',
      'export function load(f: () => string[]): string[] {\n  try {\n    return f();\n  } catch {\n    return [];\n  }\n}\n',
      'export function load(f: () => void): void {\n  try {\n    f();\n  } catch {\n    // nothing to do\n  }\n}\n',
      'export const load = (p: Promise<string>): Promise<string | undefined> => p.catch(() => undefined);\n',
      'export const load = (p: Promise<string>): Promise<string | false> => p.catch((e) => {\n  console.log(e);\n  return false;\n});\n',
    ];
    for (const code of swallowed) {
      const ts = await eslint(code, file);
      expect(ts.status, code).toBe(1);
      expect(ts.out, code).toContain('This catch swallows the error');
    }
    const handled = [
      "export function load(f: () => string): string {\n  try {\n    return f();\n  } catch (cause) {\n    throw new Error('load failed', { cause });\n  }\n}\n",
      'export function load(f: () => string): string | null {\n  try {\n    return f();\n  } catch (cause) {\n    if (!(cause instanceof SyntaxError)) throw cause;\n    return null;\n  }\n}\n',
    ];
    for (const code of handled) expect((await eslint(code, file)).status, code).toBe(0);

    const ruff = (code: string) => run('uv', ['run', '--no-sync', 'ruff', 'check', '--no-cache', '--stdin-filename', join(REPO, 'playground/apps/ai/load.py'), '-'], { input: code });
    const none = ruff('def load(f):\n    try:\n        return f()\n    except Exception:\n        return None\n');
    expect(none.status).toBe(1);
    expect(none.out).toContain('BLE001');
    const skip = ruff('def load(fs):\n    for f in fs:\n        try:\n            f()\n        except Exception:\n            continue\n');
    expect(skip.status).toBe(1);
    expect(skip.out).toContain('S112');
  });

  it('the dev port check binds the port, so a busy port is never free', async () => {
    const server: Server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    expect(await isPortFree(port)).toBe(false);
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    expect(await isPortFree(port)).toBe(true);
  });

  it('the LLM price comes from the database: no row gives no cost, a new row prices the next call', async () => {
    const booted = await bootPlayground();
    open.push(booted);
    const llm = booted.app.get(LLM);
    const ask = { messages: [{ role: 'user' as const, content: 'Count to three.' }] };
    await llm.chat('chat.reply', ask);
    await booted.app.get(LLM_PRICES).set({ driver: 'fake', model: 'fake-1', inputUsdPerMtok: 3, outputUsdPerMtok: 15, source: 'R15 test' });
    await llm.chat('chat.reply', ask);
    const rows = await booted.app.get(DB).select().from(llmCalls).orderBy(asc(llmCalls.startedAt));
    const costs = rows.filter((r) => r.task === 'chat.reply').map((r) => r.costUsd);
    expect(costs).toHaveLength(2);
    expect(costs[0]).toBeNull();
    expect(Number(costs[1])).toBeGreaterThan(0);
  });
});
