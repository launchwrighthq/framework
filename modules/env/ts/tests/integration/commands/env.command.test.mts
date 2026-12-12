// lw env file subcommands against the real env engine of the agent harness (python3 agent-harness/bin/ah).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { processEngine } from '../../../src/commands/env.command.mts';
import { checkLayout } from '../../../src/services/layout.mts';
import { LOCAL, MAIL_KEY, project, run, TOKEN } from '../../support/env-project.mts';

describe('lw env through the env engine', () => {
  it('copy moves one key into another env file and prints no value', async () => {
    const dir = project({ '.env.local': LOCAL });
    const result = await run(['copy', 'API_TOKEN', '.env.local', '.env.staging'], dir);
    expect(result).toMatchObject({ code: 0, out: ['copied API_TOKEN from .env.local to .env.staging (added)'] });
    expect(readFileSync(join(dir, '.env.staging'), 'utf8')).toBe(`# App\nAPI_TOKEN=${TOKEN}\n`);
    expect(result.all).not.toContain(TOKEN);
  });

  it('set writes the key in the layout of the registry, mode 0600, and prints no value', async () => {
    const dir = project({ '.env.local': LOCAL });
    const result = await run(['set', 'WORKERS', '4'], dir);
    expect(result).toMatchObject({ code: 0, out: ['set WORKERS in .env.local (added)'] });
    const file = join(dir, '.env.local');
    expect(readFileSync(file, 'utf8')).toBe(`# App\nAPP_URL=http://localhost:3000\nAPI_TOKEN=${TOKEN}\n\n# Mailgun\nMAILGUN_API_KEY='${MAIL_KEY}'\n\n# Queue\nWORKERS=4\n`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const template = (await run(['template'], dir)).out.join('\n');
    expect(checkLayout(readFileSync(file, 'utf8'), `${template}\n`)).toEqual([]);
    expect(result.all).not.toContain(TOKEN);
  });

  it('get --reveal prints the value, and get alone prints a fingerprint', async () => {
    const dir = project({ '.env.local': LOCAL });
    const revealed = await run(['get', 'API_TOKEN', '--reveal'], dir);
    expect(revealed).toMatchObject({ code: 0, out: [TOKEN] });
    expect((await run(['get', 'API_TOKEN'], dir)).all).not.toContain(TOKEN);
  });

  it('status and diff of two files name keys only', async () => {
    const dir = project({ '.env.local': LOCAL, '.env.staging': `# App\nAPI_TOKEN=${TOKEN}-other\n` });
    const diff = await run(['diff', '.env.local', '.env.staging'], dir);
    expect(diff.code).toBe(1);
    expect(diff.out.slice(0, 3)).toEqual(['only in .env.local: APP_URL', 'only in .env.local: MAILGUN_API_KEY', expect.stringMatching(/^differs: API_TOKEN \(a sha256:[0-9a-f]{8}, b sha256:[0-9a-f]{8}\)$/)]);
    const status = await run(['status', '.env.local'], dir);
    expect(status.code).toBe(0);
    expect(status.out).toEqual(['.env.example: no master', '.env.local: 3 keys, 0 empty']);
    for (const result of [diff, status]) expect(result.all).not.toContain(TOKEN);
  });

  it('get prints the length and a sha256 fingerprint of a value, and never the value', async () => {
    const dir = project({ '.env.local': LOCAL });
    const print = (value: string): string => createHash('sha256').update(value).digest('hex').slice(0, 8);
    const token = await run(['get', 'API_TOKEN'], dir);
    expect(token).toMatchObject({ code: 0, out: [`API_TOKEN in .env.local: set, ${TOKEN.length} chars, sha256:${print(TOKEN)}`] });
    const mail = await run(['get', 'MAILGUN_API_KEY', '--file', '.env.local'], dir);
    expect(mail.out).toEqual([`MAILGUN_API_KEY in .env.local: set, ${MAIL_KEY.length} chars, sha256:${print(MAIL_KEY)}`]);
    for (const result of [token, mail]) expect(result.all).not.toMatch(new RegExp(`${TOKEN}|${MAIL_KEY}`));
  });

  it('get exits 1 for a key with no value and for a missing file, and names no value', async () => {
    const dir = project({ '.env.local': LOCAL });
    expect(await run(['get', 'WORKERS'], dir)).toMatchObject({ code: 1, out: [], err: ['ah env: WORKERS is not in .env.local'] });
    expect(await run(['get', 'API_TOKEN', '--env', 'production'], dir)).toMatchObject({ code: 1, err: [`ah env: ${join(dir, '.env.production')} does not exist`] });
  });

  it('set refuses an undeclared key, a wrong type and a file with an undeclared key', async () => {
    const dir = project({ '.env.local': `${LOCAL}STRAY=1\n` });
    expect(await run(['set', 'NOPE', 'x'], dir)).toMatchObject({ code: 1, err: ['ah env: NOPE is not declared in any declaration file'] });
    expect(await run(['set', 'WORKERS', 'many'], dir)).toMatchObject({ code: 1, err: ["ah env: the value of WORKERS does not match type 'int'"] });
    expect(await run(['set', 'WORKERS', '3'], dir)).toMatchObject({
      code: 1,
      err: ['ah env: .env.local holds keys that no declaration file declares: STRAY. Declare or remove them first.'],
    });
    expect(readFileSync(join(dir, '.env.local'), 'utf8')).toBe(`${LOCAL}STRAY=1\n`);
  });

  it('slice lists the keys that an app gets, with the registry values of the environment', async () => {
    const dir = project({ '.env.local': LOCAL });
    expect(await run(['slice', 'client'], dir)).toMatchObject({ code: 0, out: ['APP_URL', 'WORKERS'] });
  });

  it('slice writes the slice to --out in registry order with mode 0600 and prints no value', async () => {
    const dir = project({ '.env.local': LOCAL });
    const result = await run(['slice', 'api', '--out', '.env.api'], dir);
    expect(result).toMatchObject({ code: 0, out: ['wrote 4 keys of app api to .env.api'] });
    expect(result.all).not.toContain(TOKEN);
    expect(readFileSync(join(dir, '.env.api'), 'utf8')).toBe(`# App\nAPP_URL=http://localhost:3000\nAPI_TOKEN=${TOKEN}\n\n# Mailgun\nMAILGUN_API_KEY='${MAIL_KEY}'\n\n# Queue\nWORKERS=2\n`);
    expect(statSync(join(dir, '.env.api')).mode & 0o777).toBe(0o600);
  });
});

/** A project in a new git repository, with `files` written and the paths of `tracked` added to the index. */
function gitProject(files: Record<string, string>, tracked: string[] = []): string {
  const dir = project();
  execFileSync('git', ['init', '--quiet'], { cwd: dir });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  if (tracked.length > 0) execFileSync('git', ['add', '--force', '--', ...tracked], { cwd: dir });
  return dir;
}

const misplaced = (path: string): string =>
  `${path} env.file.misplaced the file is outside the folders that lw env check covers (.); move it into one of them, delete it, or name its folder in lw env check DIR`;

describe('lw env check of misplaced env files', () => {
  it('fails an env file that git tracks in a folder outside the check', async () => {
    // git tracks the file although .gitignore names it: a tracked file stays in each commit.
    const dir = gitProject({ '.gitignore': '.env.local\n', 'apps/api/.env.local': `API_TOKEN=${TOKEN}\n` }, ['apps/api/.env.local']);
    const result = await run(['check'], dir);
    expect(result).toMatchObject({ code: 1, out: [misplaced('apps/api/.env.local')], err: [] });
    expect(result.all).not.toContain(TOKEN);
  });

  it('fails an untracked env file that git does not ignore', async () => {
    const dir = gitProject({ 'apps/api/.env.production': `API_TOKEN=${TOKEN}\n` });
    expect(await run(['check'], dir)).toMatchObject({ code: 1, out: [misplaced('apps/api/.env.production')], err: [] });
  });

  it('passes an untracked env file that .gitignore covers', async () => {
    const dir = gitProject({ '.gitignore': '.env*\n!.env*.example\n', 'apps/api/.env.local': `API_TOKEN=${TOKEN}\n` });
    expect(await run(['check'], dir)).toMatchObject({ code: 0, out: [], err: [] });
  });

  it('passes a tracked env file in a folder that the check covers', async () => {
    const dir = gitProject({ '.env.staging.example': '# App\nAPP_URL=\n', 'apps/api/.env.example': '# Generated\n\n# App\nAPP_URL=\n' }, ['.env.staging.example', 'apps/api/.env.example']);
    expect(await run(['check', dir, join(dir, 'apps', 'api')], dir)).toMatchObject({ code: 0, out: [], err: [] });
  });

  it('prints one note and passes in a folder that git does not hold', async () => {
    const dir = project({ '.env.local': LOCAL });
    mkdirSync(join(dir, 'apps'));
    writeFileSync(join(dir, 'apps', '.env.local'), LOCAL);
    expect(await run(['check'], dir)).toMatchObject({
      code: 0,
      out: [`lw env check: ${dir} is in no git repository, so the check for misplaced env files did not run`],
      err: [],
    });
  });
});

describe('processEngine', () => {
  it('stops a stuck engine when its timeout passes', async () => {
    const dir = project();
    mkdirSync(join(dir, '.claude', 'agent-harness', 'bin'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'agent-harness', 'bin', 'ah'), 'import time\nwhile True:\n    time.sleep(1)\n');
    await expect(processEngine(dir, 300)(['status'])).rejects.toMatchObject({ code: 'env.engine.timeout', context: { timeoutMs: 300 } });
  });

  it('gives lw env the limit of config key env.engineTimeoutMs', async () => {
    const dir = project();
    mkdirSync(join(dir, '.claude', 'agent-harness', 'bin'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'agent-harness', 'bin', 'ah'), 'import time\nwhile True:\n    time.sleep(1)\n');
    await expect(run(['status'], dir, { config: { env: { engineTimeoutMs: 250 } } })).rejects.toMatchObject({ code: 'env.engine.timeout', context: { timeoutMs: 250 } });
  });
});
