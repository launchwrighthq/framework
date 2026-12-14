// `lw add app status --template status` gives a project made by `lw new` a status app that passes
// `lw check` and `lw env check`, and `lw env slice status` lists the status keys and the supplier
// keys that discovery reads. The project sits in the OS temp folder and installs against this
// checkout with no network; it gets the env engine of the playground, as `lw harness sync` gives one.
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { linkWorkspace, lw, PLAYGROUND } from '../support/playground.mts';

/** The modules of the status template, the env module, and two modules whose supplier keys the status app probes. */
const MODULES = 'db,queue,secrets,http,telegram,observe,ops,env,gpu,llm';

/** Fake values of the local env file: the status keys, two supplier keys and one key that only the api app gets. */
const ENV_LOCAL = [
  'STATUS_HOME_CHAT_ID=-1001234567890',
  'STATUS_BOT_TOKEN=7000000001:fake-status-token',
  'RUNPOD_API_KEY=fake-runpod-key',
  'LLM_DEEPSEEK_DRIVER=openai-compatible',
  'LLM_DEEPSEEK_API_KEY=fake-deepseek-key',
  'GPU_REGISTRY_PASSWORD=fake-registry-password',
];

const scratch: string[] = [];
afterAll(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

describe('lw add app status --template status', () => {
  it('writes a status app that passes lw check and lw env check, with the probe keys in its slice', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'lw-status-app-')));
    scratch.push(base);
    const made = lw(['new', 'acme', '--modules', MODULES, '--no-install'], base);
    expect(made.status, made.stdout + made.stderr).toBe(0);
    const root = join(base, 'acme');
    await linkWorkspace(root);
    await cp(join(PLAYGROUND, '.claude/agent-harness'), join(root, '.claude/agent-harness'), { recursive: true });

    const add = lw(['add', 'app', 'status', '--template', 'status'], root);
    expect(add.status, add.stdout + add.stderr).toBe(0);
    expect(add.stdout).toContain('wrote    apps/status/src/main.mts');
    expect(await readFile(join(root, 'launchwright.config.ts'), 'utf8')).toContain("'apps/status/env.toml'");
    const contract = lw(['apps', 'contract'], root);
    expect(contract.status, contract.stdout + contract.stderr).toBe(0);

    const check = lw(['check'], root);
    expect(check.status, check.stdout + check.stderr).toBe(0);
    const envCheck = lw(['env', 'check'], root);
    expect(envCheck.status, envCheck.stdout + envCheck.stderr).toBe(0);

    await writeFile(join(root, '.env.local'), `${ENV_LOCAL.join('\n')}\n`, { mode: 0o600 });
    const slice = lw(['env', 'slice', 'status'], root);
    expect(slice.status, slice.stdout + slice.stderr).toBe(0);
    for (const key of ['STATUS_HOME_CHAT_ID', 'STATUS_BOT_TOKEN', 'RUNPOD_API_KEY', 'LLM_DEEPSEEK_API_KEY']) expect(slice.stdout).toContain(key);
    expect(slice.stdout).not.toContain('GPU_REGISTRY_PASSWORD');
    expect(slice.stdout).not.toContain('fake-runpod-key');
  });
});
