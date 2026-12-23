import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { testingConfig } from '@launchwrighthq/testing';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { type HarnessCommandOptions } from '../../../src/commands/harness.command.mts';
import { DEFAULT_GATE_FILES, harnessConfig } from '../../../src/config.mts';
import { CONFIG_FILE, CONFIG_HEADER } from '../../../src/services/config-file.mts';
import { LEGACY_LOCK } from '../../../src/services/engine.mts';
import { DEVBOX_IGNORE, GITIGNORE_FILE } from '../../../src/services/gitignore.mts';
import { AGENT_HARNESS_DIR } from '../../../src/services/module-dir.mts';
import { MODULES_DIR, makeProject, read, run, write } from '../../support/project.mts';

/** A project and a module `demo` with a guard hook, a rule that names config values, and a skill. */
async function project(): Promise<{ root: string; module: string }> {
  const root = await makeProject();
  const module = join(root, 'vendor', 'demo');
  write(
    module,
    'harness.toml',
    [
      '[[hook]]',
      'id = "demo-guard"',
      'summary = "Refuse rm -rf"',
      'events = ["PreToolUse"]',
      'matcher = "Bash"',
      'script = "assets/hooks/demo-guard.py"',
      '',
      '[[hook.fixture]]',
      'tool = "Bash"',
      'command = "rm -rf build"',
      'expect = "deny"',
      'contains = "rm -rf"',
      '',
      '[[hook.fixture]]',
      'tool = "Bash"',
      'command = "ls"',
      'expect = "silent"',
      '',
      '[[rule]]',
      'id = "demo"',
      'summary = "Demo rule"',
      'file = "assets/rules/demo.md"',
      'paths = ["**/tests/**"]',
      '',
    ].join('\n'),
  );
  write(
    module,
    'assets/hooks/demo-guard.py',
    [
      'import json, sys',
      'command = json.load(sys.stdin).get("tool_input", {}).get("command", "")',
      'if "rm -rf" in command:',
      '    reason = "demo-guard refuses rm -rf"',
      '    out = {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": reason}',
      '    print(json.dumps({"hookSpecificOutput": out}))',
      '',
    ].join('\n'),
  );
  write(module, 'assets/rules/demo.md', '# Demo\n\nA hung test stops after {{lw:demo.timeout}} s on {{lw:baseBranch}}.\n');
  return { root, module };
}

function demo(module: string, timeout = 60, config: unknown = {}): Partial<HarnessCommandOptions> {
  return { modules: [{ name: 'demo', dir: module }], config, section: async (name) => (name === 'demo' ? { timeout } : undefined) };
}

/** `ah config get <key>` of the project, as a skill runs it. */
function configGet(root: string, key: string): string {
  return execFileSync('python3', [join(root, '.claude/agent-harness/bin/ah'), 'config', 'get', key], { cwd: root, encoding: 'utf8' }).trim();
}

describe('lw harness sync', () => {
  it('writes the generated config, then installs the package and the module manifest', async () => {
    const { root, module } = await project();
    const result = await run(root, ['sync'], demo(module, 60, { baseBranch: 'trunk' }));
    expect([result.code, result.err]).toEqual([0, []]);
    expect(result.out[0]).toBe(`wrote ${CONFIG_FILE}`);
    expect(result.out.at(-1)).toMatch(/^harness: \d+ hooks, \d+ rules, \d+ skills, \d+ git hooks; \d+ changes$/);
    expect(read(root, CONFIG_FILE).startsWith(`${CONFIG_HEADER}\n`)).toBe(true);
    expect(configGet(root, 'harness.baseBranch')).toBe('trunk');
    expect(read(root, '.claude/rules/lw/demo.md')).toBe('---\npaths:\n  - "**/tests/**"\n---\n# Demo\n\nA hung test stops after 60 s on trunk.\n');
    expect(read(root, '.claude/settings.json')).toContain('.claude/agent-harness/manifests/demo/assets/hooks/demo-guard.py');
    expect(JSON.parse(read(root, '.claude/settings.json')).permissions).toEqual({ allow: ['Bash(*)', 'Edit(*)'] });
    expect(existsSync(join(root, '.claude/skills/lw-land/SKILL.md'))).toBe(true);
    expect(read(root, 'AGENTS.md')).toContain('Keep it simple.');
  });

  it('adds the devbox output folder to the .gitignore of the project once', async () => {
    const { root, module } = await project();
    write(root, GITIGNORE_FILE, 'node_modules/\n');
    const result = await run(root, ['sync'], demo(module));
    expect(result.out.slice(0, 2)).toEqual([`wrote ${CONFIG_FILE}`, `wrote ${GITIGNORE_FILE}`]);
    expect(read(root, GITIGNORE_FILE).split('\n')).toEqual(expect.arrayContaining(['node_modules/', DEVBOX_IGNORE, '/.claude/state/']));
    write(root, '.build/report.json', '{}\n');
    expect(execFileSync('git', ['status', '--porcelain', '--untracked-files=all', '.build'], { cwd: root, encoding: 'utf8' })).toBe('');
  });

  it('gives the comment budget defaults of the config schema to the engine', async () => {
    const { root, module } = await project();
    expect((await run(root, ['sync'], demo(module))).code).toBe(0);
    expect(JSON.parse(configGet(root, 'harness.comments'))).toEqual(harnessConfig.parse({}).comments);
  });

  it('changes nothing on a second sync and passes the check', async () => {
    const { root, module } = await project();
    expect((await run(root, ['sync'], demo(module))).code).toBe(0);
    const again = await run(root, ['sync'], demo(module));
    expect(again.out).toEqual([expect.stringMatching(/^always-loaded rules: \d+ files \d+ chars$/), expect.stringMatching(/; nothing changed$/)]);
    const check = await run(root, ['check'], demo(module));
    expect([check.code, check.out.at(-1)]).toEqual([0, 'ah check: the installed files match the lockfile']);
  });

  it('rewrites the rule when the module value changes', async () => {
    const { root, module } = await project();
    expect((await run(root, ['sync'], demo(module, 60))).code).toBe(0);
    expect((await run(root, ['sync'], demo(module, 90))).out).toContain('wrote .claude/rules/lw/demo.md');
    expect(read(root, '.claude/rules/lw/demo.md')).toContain('A hung test stops after 90 s on main.');
  });

  it('gives the testing rule the values of the testing section', async () => {
    const root = await makeProject();
    const preset = testingConfig.parse({});
    const vitest = { test: 75, hook: 150 };
    const result = await run(root, ['sync'], {
      modules: [{ name: 'testing', dir: join(MODULES_DIR, 'testing') }],
      config: { testCommand: 'pnpm lw-test' },
      section: async (name) => (name === 'testing' ? { ...preset, timeouts: { ...preset.timeouts, vitest } } : undefined),
    });
    expect([result.code, result.err]).toEqual([0, []]);
    expect(read(root, '.claude/rules/lw/testing.md')).toContain('Vitest stops a hung test after 75 s and a hung hook after 150 s.');
    expect(read(root, '.claude/rules/lw/testing.md')).toContain('In this project, `lw test` runs as `pnpm lw-test`.');
  });

  it('gives the verify skill and the gate files to the config that a skill reads', async () => {
    const root = await makeProject();
    const modules = [{ name: 'qa', dir: join(MODULES_DIR, 'qa') }];
    expect((await run(root, ['sync'], { modules })).code).toBe(0);
    expect(configGet(root, 'harness.verifySkill')).toBe('lw-qa-pass');
    expect(JSON.parse(configGet(root, 'harness.land.gateFiles'))).toEqual(DEFAULT_GATE_FILES);
    expect(existsSync(join(root, '.claude/skills/lw-qa-pass/SKILL.md'))).toBe(true);
    const own = { modules, config: { verifySkill: 'check-app', land: { gateFiles: ['ci/**'] } } };
    expect((await run(root, ['sync'], own)).code).toBe(0);
    expect(configGet(root, 'harness.verifySkill')).toBe('check-app');
    expect(JSON.parse(configGet(root, 'harness.land.gateFiles'))).toEqual(['ci/**']);
    expect((await run(root, ['check'], own)).code).toBe(0);
  });

  it('names the placeholder when no section gives its value', async () => {
    const { root, module } = await project();
    const result = await run(root, ['sync'], { modules: [{ name: 'demo', dir: module }] });
    expect(result.code).toBe(1);
    expect(result.err).toEqual([`harness: ${join(module, 'assets/rules/demo.md')} uses {{lw:demo.timeout}}, which is not a config value`]);
  });

  it('removes the files of the TypeScript installer before the install', async () => {
    const { root, module } = await project();
    write(root, '.claude/hooks/lw/run.sh', 'exit 0\n');
    write(root, LEGACY_LOCK, JSON.stringify({ files: ['.claude/hooks/lw/run.sh', LEGACY_LOCK], links: [] }));
    const result = await run(root, ['sync'], demo(module));
    expect(result.out).toEqual(expect.arrayContaining(['removed .claude/hooks/lw/run.sh', `removed ${LEGACY_LOCK}`]));
    expect(existsSync(join(root, '.claude/hooks'))).toBe(false);
  });

  it('writes the deploy section from the deploy workflow and the targets file', async () => {
    const root = await makeProject();
    write(root, 'deploy/targets.toml', '[targets.staging]\ndriver = "fake"\n');
    const modules = ['ci', 'deploy', 'env'].map((name) => ({ name, dir: join(MODULES_DIR, name) }));
    expect((await run(root, ['sync'], { modules, section: async () => undefined })).code).toBe(0);
    const config = parse(read(root, CONFIG_FILE)) as Record<string, any>;
    expect(config.deploy.ci.workflows).toEqual(['deploy.yml']);
    expect(config.deploy.environments).toEqual({ staging: { match: { runName: 'deploy staging' } } });
    expect(config.env).toEqual({ master: '.env.example', declarations: ['env.toml'] });
    expect(configGet(root, 'deploy.phases.serving')).toBe('{"apply": "nodes"}');
    expect(existsSync(join(root, '.claude/skills/lw-deploy-compose-ssh/SKILL.md'))).toBe(true);
  });

  it('writes the store and the stores of the env section to the config file', async () => {
    const root = await makeProject();
    const store = { kind: 'aws-secrets-manager', name: 'app/{env}/env', region: 'eu-west-1' };
    const stores = [{ name: 'cloud', kind: 'aws-secrets-manager', region: 'eu-west-1', apps: ['api'] }];
    const modules = [{ name: 'env', dir: join(MODULES_DIR, 'env') }];
    expect((await run(root, ['sync'], { modules, section: async (name) => (name === 'env' ? { files: ['env.toml'], store, stores } : undefined) })).code).toBe(0);
    expect((parse(read(root, CONFIG_FILE)) as { env: unknown }).env).toEqual({ master: '.env.example', declarations: ['env.toml'], store, stores });
  });
});

describe('lw harness check', () => {
  it('names the config file when it differs from what sync writes', async () => {
    const { root, module } = await project();
    expect((await run(root, ['sync'], demo(module))).code).toBe(0);
    const result = await run(root, ['check'], demo(module, 60, { baseBranch: 'trunk' }));
    expect(result.code).toBe(1);
    expect(result.out[0]).toBe(`${CONFIG_FILE} differs`);
    expect(result.err).toEqual([`harness: ${CONFIG_FILE} differs from the Launchwright config; run lw harness sync`]);
  });

  it('names the .gitignore when it no longer ignores the devbox output folder', async () => {
    const { root, module } = await project();
    expect((await run(root, ['sync'], demo(module))).code).toBe(0);
    write(root, GITIGNORE_FILE, read(root, GITIGNORE_FILE).replace(`${DEVBOX_IGNORE}\n`, ''));
    const result = await run(root, ['check'], demo(module));
    expect(result.code).toBe(1);
    expect(result.out[0]).toBe(`${GITIGNORE_FILE} differs`);
    expect(result.err).toEqual([`harness: ${GITIGNORE_FILE} does not ignore the devbox output folder; run lw harness sync`]);
  });

  it('names an installed file that an edit changed', async () => {
    const { root, module } = await project();
    expect((await run(root, ['sync'], demo(module))).code).toBe(0);
    write(root, '.claude/rules/lw/demo.md', `${read(root, '.claude/rules/lw/demo.md')}x`);
    const result = await run(root, ['check'], demo(module));
    expect(result.code).toBe(1);
    expect(result.out).toContain('.claude/rules/lw/demo.md edited');
  });
});

describe('lw harness selftest and lint', () => {
  it('runs every fixture of the installed hooks for both clients', async () => {
    const { root, module } = await project();
    // These three package hooks hold most of the fixtures, and their Python runs make this test slow.
    // The agent-harness repository tests them; the other package hooks stay installed here.
    const install = demo(module, 60, { disable: ['bash-read-guard', 'deny-env-reads', 'workspace-guard'] });
    expect((await run(root, ['sync'], install)).code).toBe(0);
    const result = await run(root, ['selftest'], install);
    expect(result.out.filter((l) => l.startsWith('FAIL'))).toEqual([]);
    expect(result.out).toEqual(expect.arrayContaining(['ok   demo-guard claude Bash rm -rf build', 'ok   demo-guard codex Bash rm -rf build']));
    expect(result.code).toBe(0);
  });

  it('prints each comment budget finding and exits 1', async () => {
    const root = await makeProject();
    const block = ['/**', ...Array.from({ length: 24 }, (_, i) => ` * line ${i}`), ' */', 'export const v = 1;', ''].join('\n');
    write(root, 'src/a.mts', block);
    const result = await run(root, ['comments'], { packageDir: AGENT_HARNESS_DIR });
    expect([result.code, result.out[0]]).toEqual([1, 'src/a.mts has a 26-line comment block, cap 25']);
  });

  it('finds a banned word and passes clean text', async () => {
    const root = await makeProject();
    write(root, 'docs/bad.md', 'We leverage the cache.\n');
    write(root, 'docs/good.md', 'We use the cache.\n');
    const bad = await run(root, ['lint', 'docs/bad.md'], { packageDir: AGENT_HARNESS_DIR });
    expect(bad.code).toBe(1);
    expect(bad.out.join('\n')).toContain('leverage');
    expect((await run(root, ['lint', 'docs/good.md'])).code).toBe(0);
  });
});
