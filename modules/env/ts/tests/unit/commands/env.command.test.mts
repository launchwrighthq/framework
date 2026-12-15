import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type EnvCommandOptions, envCommand } from '../../../src/commands/env.command.mts';
import { fakeEngine, project, REGISTRY, run as runIn } from '../../support/env-project.mts';
import { FIXTURE_PATHS, TEMPLATE } from '../../support/paths.mts';

// The unit tier starts no child process, so `lw env check` gets a file list here instead of git ls-files.
const NO_PROJECT_FILES = { projectFiles: async (): Promise<string[]> => [] };

async function run(args: string[], cwd: string, extra: Partial<EnvCommandOptions> = NO_PROJECT_FILES): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await envCommand.run(args, { cwd, out: (line) => out.push(line), err: (line) => err.push(line), ...extra });
  return { code, out, err };
}

describe('lw env', () => {
  it('is a command spec with a name and a summary', () => {
    expect(envCommand.name).toBe('env');
    expect(envCommand.summary.length).toBeGreaterThan(0);
  });

  it('check: reports the findings of the current directory and exits 1', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lw-env-command-'));
    writeFileSync(join(directory, '.env.example'), 'KEY=value-not-printed\n');
    const { code, out } = await run(['check'], directory);
    expect(code).toBe(1);
    expect(out[0]).toBe(`${join(directory, '.env.example')}:1 L5 the master does not open with a generated \`#\` block`);
    expect(out.join('\n')).not.toContain('value-not-printed');
  });

  it('check: exits 0 for a clean DIR', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lw-env-command-'));
    writeFileSync(join(directory, '.env.example'), readFileSync(TEMPLATE, 'utf8'));
    expect(await run(['check', directory], tmpdir())).toEqual({ code: 0, out: [], err: [] });
  });

  it('check: fails an env file outside the checked folders and passes one inside them', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lw-env-command-'));
    const projectFiles = async (): Promise<string[]> => ['.env.example', 'apps/api/.env.local', 'apps/api/main.ts'];
    const finding = 'apps/api/.env.local env.file.misplaced the file is outside the folders that lw env check covers (.); move it into one of them, delete it, or name its folder in lw env check DIR';
    expect(await run(['check'], directory, { projectFiles })).toEqual({ code: 1, out: [finding], err: [] });
    const api = join(directory, 'apps', 'api');
    mkdirSync(api, { recursive: true });
    expect(await run(['check', directory, api], directory, { projectFiles })).toEqual({ code: 0, out: [], err: [] });
  });

  it('check: prints one note and passes outside a git repository', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lw-env-command-'));
    const projectFiles = async (): Promise<undefined> => undefined;
    expect(await run(['check'], directory, { projectFiles })).toEqual({
      code: 0,
      out: [`lw env check: ${directory} is in no git repository, so the check for misplaced env files did not run`],
      err: [],
    });
  });

  it('template: prints the master with secrets blank', async () => {
    const { code, out } = await run(['template', ...FIXTURE_PATHS], tmpdir());
    expect(code).toBe(0);
    expect(`${out.join('\n')}\n`).toBe(readFileSync(TEMPLATE, 'utf8'));
  });

  it('template: names each registry problem and exits 1', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lw-env-command-'));
    writeFileSync(join(directory, 'env.toml'), '[keys.lower]\n');
    const { code, out, err } = await run(['template'], directory);
    expect(code).toBe(1);
    expect(out).toEqual([]);
    expect(err).toEqual([`${join(directory, 'env.toml')}: key name 'lower' is not UPPER_SNAKE_CASE`]);
  });

  it('prints the usage and exits 2 for an unknown subcommand', async () => {
    const { code, err } = await run(['print', 'KEY'], tmpdir());
    expect(code).toBe(2);
    expect(err[0]).toMatch(/^usage: lw env/);
  });

  it('prints the usage on standard output and exits 0 for --help, -h and help', async () => {
    for (const flag of ['--help', '-h', 'help']) {
      const { code, out, err } = await run([flag], tmpdir());
      expect({ code, err }).toEqual({ code: 0, err: [] });
      expect(out[0]).toMatch(/^usage: lw env/);
    }
  });

  it('says in the usage that the CI template lists the tool keys too', async () => {
    const { out } = await run(['--help'], tmpdir());
    expect(out.find((line) => line.includes('lw env template --ci'))).toMatch(/the template of the operator, both and tool keys$/);
  });

  it('lists every file subcommand of the env engine in the usage', async () => {
    const { err } = await run(['print'], tmpdir());
    for (const sub of ['status', 'where', 'unset', 'copy', 'move', 'rename', 'diff A B', 'merge', 'layout', 'template --examples', 'init', 'get KEY --reveal']) {
      expect(err.some((line) => line.includes(`lw env ${sub}`))).toBe(true);
    }
  });
});

describe('lw env and the env engine', () => {
  const engineRun = async (args: string[], cwd: string, result = { code: 0, stdout: 'from the engine\n', stderr: '' }) => {
    const engine = fakeEngine(result);
    const out: string[] = [];
    const err: string[] = [];
    const code = await envCommand.run(args, { cwd, out: (line) => out.push(line), err: (line) => err.push(line), engine });
    return { code, out, err, calls: engine.calls };
  };

  it('passes a file subcommand to the engine with the project root and its env.toml files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-env-engine-'));
    writeFileSync(join(dir, 'env.toml'), '');
    const result = await engineRun(['copy', 'API_TOKEN', '.env.local', '.env.staging', '--as', 'TOKEN'], dir);
    expect(result).toMatchObject({ code: 0, out: ['from the engine'] });
    expect(result.calls).toEqual([
      { args: ['--root', dir, '--declarations', join(dir, 'env.toml'), 'copy', 'API_TOKEN', '.env.local', '.env.staging', '--as', 'TOKEN'], input: undefined },
    ]);
  });

  it('gives the exit code and the error lines of the engine back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-env-engine-'));
    const result = await engineRun(['unset', 'NOPE', '.env.local'], dir, { code: 1, stdout: '', stderr: 'ah env: NOPE is not in .env.local\n' });
    expect(result).toMatchObject({ code: 1, out: [], err: ['ah env: NOPE is not in .env.local'] });
    expect(result.calls[0]!.args).toEqual(['--root', dir, 'unset', 'NOPE', '.env.local']);
  });

  it('sends diff of two files, keys of a file and template --examples to the engine', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-env-engine-'));
    const calls = [
      ...(await engineRun(['diff', '.env.local', '.env.staging'], dir)).calls,
      ...(await engineRun(['keys', '.env.local'], dir)).calls,
      ...(await engineRun(['template', '--examples', '.env.staging'], dir)).calls,
    ];
    expect(calls.map((call) => call.args.slice(2))).toEqual([
      ['diff', '.env.local', '.env.staging'],
      ['keys', '.env.local'],
      ['template', '.env.staging'],
    ]);
  });
});

describe('lw env template --env', () => {
  it('prints the template of one environment with secrets blank, and writes it with --write', async () => {
    const dir = project();
    const r = await runIn(['template', '--env', 'local'], dir);
    expect(r.out).toEqual(['# App', 'APP_URL=', 'API_TOKEN=', '', '# Mailgun', 'MAILGUN_API_KEY=', '', '# Queue', 'WORKERS=2']);
    expect((await runIn(['template', '--env', 'local', '--write'], dir)).out).toEqual([`wrote ${join(dir, '.env.local.example')}`]);
    expect(readFileSync(join(dir, '.env.local.example'), 'utf8')).toBe(`${r.out.join('\n')}\n`);
  });
});

describe('lw env check master drift', () => {
  it('names the first line where .env.example differs, and template --write removes the finding', async () => {
    const dir = project();
    expect((await runIn(['template', '--write'], dir)).out).toEqual([`wrote ${join(dir, '.env.example')}`]);
    expect(await runIn(['check'], dir, NO_PROJECT_FILES)).toMatchObject({ code: 0, out: [] });
    const master = readFileSync(join(dir, '.env.example'), 'utf8');
    const line = master.split('\n').indexOf('WORKERS=') + 1;
    writeFileSync(join(dir, '.env.example'), master.replace('WORKERS=', 'WORKERS=value-not-printed'));
    const drift = await runIn(['check'], dir, NO_PROJECT_FILES);
    expect(drift.code).toBe(1);
    expect(drift.out).toEqual([`${join(dir, '.env.example')}:${line} env.master.drift the value of WORKERS differs from lw env template; run lw env template --write`]);
    await runIn(['template', '--write'], dir);
    expect(await runIn(['check'], dir, NO_PROJECT_FILES)).toMatchObject({ code: 0, out: [] });
  });
});

describe('lw env template and check with env.files', () => {
  const STATUS_KEY = '[keys.STATUS_TOKEN]\ntype = "string"\nsecret = true\nblock = "Status"\napps = ["status"]\nsummary = "Status token"\n';
  const config = { env: { files: ['env.toml', 'apps/status/env.toml', 'apps/missing/env.toml'] } };

  /** The test project with `apps/status/env.toml`, which `config` lists in `env.files`. */
  function appProject(): string {
    const dir = project();
    mkdirSync(join(dir, 'apps', 'status'), { recursive: true });
    writeFileSync(join(dir, 'apps', 'status', 'env.toml'), STATUS_KEY);
    return dir;
  }

  it('template with no FILE merges the files of env.files that exist', async () => {
    const dir = appProject();
    const r = await runIn(['template'], dir, { config });
    expect(r.code).toBe(0);
    expect(r.out.slice(-3)).toEqual(['# Status', '# Status token', 'STATUS_TOKEN=']);
    expect((await runIn(['template'], dir)).out).not.toContain('STATUS_TOKEN=');
  });

  it('check of the project root reads the files of env.files, and another DIR reads its own env.toml', async () => {
    const dir = appProject();
    expect((await runIn(['template', '--write'], dir, { config })).code).toBe(0);
    const master = readFileSync(join(dir, '.env.example'), 'utf8');
    expect(master).toContain('STATUS_TOKEN=');
    expect(await runIn(['check'], dir, { ...NO_PROJECT_FILES, config })).toMatchObject({ code: 0, out: [] });
    const line = master.split('\n').indexOf('# Status') + 1;
    expect(await runIn(['check'], dir, NO_PROJECT_FILES)).toEqual({
      code: 1,
      out: [`${join(dir, '.env.example')}:${line} env.master.drift lw env template writes the end of the file here, the file holds "# Status"; run lw env template --write`],
      err: [],
      all: expect.any(String),
    });
    const other = mkdtempSync(join(tmpdir(), 'lw-env-other-'));
    writeFileSync(join(other, 'env.toml'), REGISTRY);
    expect((await runIn(['template', '--write'], other)).code).toBe(0);
    expect(await runIn(['check', other], dir, { ...NO_PROJECT_FILES, config })).toMatchObject({ code: 0, out: [] });
  });
});

/** The test env.toml with an operator key, a key of scope both, and the deploy environments production and eu-west. */
function operatorProject(files: Record<string, string> = {}): string {
  const operator = '\n[keys.GHCR_TOKEN]\ntype = "string"\nsecret = true\nblock = "Registry"\nscope = "operator"\nsummary = "Registry token"\n';
  const both = REGISTRY.replace('summary = "Public URL"\n', 'summary = "Public URL"\nscope = "both"\n');
  const dir = project({ 'env.toml': `${both}${operator}`, ...files });
  mkdirSync(join(dir, 'deploy'));
  writeFileSync(join(dir, 'deploy', 'environments.toml'), '[environments.production]\n[environments.eu-west]\n');
  return dir;
}

const CI_EXAMPLE = '# App\n# Public URL\nAPP_URL=\n\n# Registry\n# Registry token\nGHCR_TOKEN=\n';

describe('lw env template and .env.ci.example', () => {
  it('writes .env.example without the operator key and .env.ci.example with the operator and both keys', async () => {
    const dir = operatorProject();
    expect((await runIn(['template', '--write'], dir)).out).toEqual([`wrote ${join(dir, '.env.example')}`, `wrote ${join(dir, '.env.ci.example')}`]);
    expect(readFileSync(join(dir, '.env.example'), 'utf8')).not.toContain('GHCR_TOKEN');
    expect(readFileSync(join(dir, '.env.ci.example'), 'utf8')).toBe(CI_EXAMPLE);
    expect(await runIn(['check'], dir, NO_PROJECT_FILES)).toMatchObject({ code: 0, out: [] });
  });

  it('prints .env.ci.example with --ci, and writes only that file with --ci --write', async () => {
    const dir = operatorProject();
    expect((await runIn(['template', '--ci'], dir)).out).toEqual(CI_EXAMPLE.slice(0, -1).split('\n'));
    expect((await runIn(['template', '--ci', '--write'], dir)).out).toEqual([`wrote ${join(dir, '.env.ci.example')}`]);
    expect(existsSync(join(dir, '.env.example'))).toBe(false);
  });

  it('writes no .env.ci.example for a registry with no operator key', async () => {
    const dir = project();
    expect((await runIn(['template', '--write'], dir)).out).toEqual([`wrote ${join(dir, '.env.example')}`]);
    expect(existsSync(join(dir, '.env.ci.example'))).toBe(false);
  });
});

describe('lw env check operator template drift', () => {
  it('names the first line where .env.ci.example differs, and template --write removes the finding', async () => {
    const dir = operatorProject();
    await runIn(['template', '--write'], dir);
    writeFileSync(join(dir, '.env.ci.example'), '# Registry\nGHCR_TOKEN=\n');
    const drift = await runIn(['check'], dir, NO_PROJECT_FILES);
    expect(drift.code).toBe(1);
    expect(drift.out).toEqual([`${join(dir, '.env.ci.example')}:1 env.ci.drift lw env template writes "# App" here, the file holds "# Registry"; run lw env template --write`]);
    await runIn(['template', '--write'], dir);
    expect(await runIn(['check'], dir, NO_PROJECT_FILES)).toMatchObject({ code: 0, out: [] });
  });

  it('keeps the extra keys of a hand-written file and lists each one that is no environment key', async () => {
    const own = '# App\nAPP_URL=\nAPP_URL_EU_WEST=\nAPP_URL_QA=\n\n# Registry\nGHCR_TOKEN=\n\n# Sentry\nSENTRY_AUTH_TOKEN=\n';
    const dir = operatorProject({ '.env.ci.example': own });
    await runIn(['template', '--write'], dir);
    // The rewrite adds the summary line of each registry key and keeps the extra lines as written.
    expect(readFileSync(join(dir, '.env.ci.example'), 'utf8')).toBe('# App\n# Public URL\nAPP_URL=\nAPP_URL_EU_WEST=\nAPP_URL_QA=\n\n# Registry\n# Registry token\nGHCR_TOKEN=\n\n# Sentry\nSENTRY_AUTH_TOKEN=\n');
    const r = await runIn(['check'], dir, NO_PROJECT_FILES);
    expect(r.code).toBe(0);
    expect(r.out).toEqual([
      `${join(dir, '.env.ci.example')} env.ci.extra key APP_URL_QA is no operator or both key of env.toml; lw env template --write keeps it`,
      `${join(dir, '.env.ci.example')} env.ci.extra key SENTRY_AUTH_TOKEN is no operator or both key of env.toml; lw env template --write keeps it`,
    ]);
  });
});

describe('lw env keys --app', () => {
  it('lists the keys of the app for a process of the app', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-env-keys-'));
    const key = (name: string, apps: string) => `[keys.${name}]\ntype = "string"\nsecret = false\nblock = "App"\napps = ${apps}\nsummary = "${name}"\n`;
    writeFileSync(join(dir, 'env.toml'), key('SITE_NAME', '["reports"]') + key('WORKER_LIMIT', '["reports.worker"]') + key('CONTROL_PORT', '["reports.control"]'));
    const { code, out } = await runIn(['keys', '--app', 'reports.worker'], dir);
    expect(code).toBe(0);
    expect(out).toEqual(['SITE_NAME string plain optional apps=reports', 'WORKER_LIMIT string plain optional apps=reports.worker']);
  });

  it('lists the keys of the process named after the app for a bare app, as the Python loader does', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-env-keys-'));
    const key = (name: string, apps: string) => `[keys.${name}]\ntype = "string"\nsecret = false\nblock = "App"\napps = ${apps}\nsummary = "${name}"\n`;
    writeFileSync(join(dir, 'env.toml'), key('ACCOUNT_KEY_NAME', '["reports.reports"]') + key('WORKER_LIMIT', '["reports.worker"]'));
    const { code, out } = await runIn(['keys', '--app', 'reports'], dir);
    expect(code).toBe(0);
    expect(out).toEqual(['ACCOUNT_KEY_NAME string plain optional apps=reports.reports']);
  });
});
