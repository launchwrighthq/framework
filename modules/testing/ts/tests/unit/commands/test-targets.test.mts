import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import targets from '../../../src/commands/test-targets.mts';
import type { TestCommandOptions } from '../../../src/commands/test.command.mts';
import { testingConfig } from '../../../src/config.mts';
import { MIN_CLIENT_VERSION } from '../../../src/drivers/target/devbox-client.mts';
import { FakeTarget } from '../../../src/drivers/target/fake.mts';
import { targetManager } from '../../../src/services/targets.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

/** A fixture target of the project: no built-in name, its own capabilities and its own detail. */
class LabTarget extends FakeTarget {
  override readonly capabilities: ReadonlySet<string> = new Set(['reports']);

  detail(): string {
    return 'rack 7';
  }
}

const config = { testing: { targets: { full: 'devbox-ssh', 'devbox-ssh': { target: 'lan1' } } } };

async function io(lockfile = 'package-lock.json'): Promise<{ opts: TestCommandOptions; out: string[]; err: string[]; root: string }> {
  const root = await tmpDir();
  await writeFile(join(root, 'package.json'), '{ "name": "shop" }\n');
  await writeFile(join(root, lockfile), '{}\n');
  const out: string[] = [];
  const err: string[] = [];
  return { root, out, err, opts: { cwd: root, out: (l) => out.push(l), err: (l) => err.push(l), config, env: {} } };
}

describe('lw test targets', () => {
  it('lists each target with its capabilities and its role', async () => {
    const t = await io();
    expect(await targets.run(['list'], t.opts)).toBe(0);
    expect(t.out).toEqual([
      'local          services, reports                      default',
      'devbox-ssh     services, reports, isolated            full   devbox target lan1',
      'devbox-runpod  services, reports, isolated, rented',
      'actions        reports, isolated, rented                     workflow gate.yml',
      'fake           services, reports, isolated, rented',
      `devbox client: @launchwrighthq/devbox-client github:launchwrighthq/devbox-client#v${MIN_CLIENT_VERSION} at node_modules/.bin/devbox; DEVBOX_STRICT=1 on every call`,
    ]);
  });

  it('lists a target that the project adds with its own capabilities and detail', async () => {
    const t = await io();
    const manager = targetManager(testingConfig.parse(config.testing));
    manager.extend('lab', () => new LabTarget());
    expect(await targets.run(['list'], { ...t.opts, targets: manager })).toBe(0);
    expect(t.out.at(-2)).toBe('lab            reports                                       rack 7');
  });

  it('pins the devbox client in package.json and checks the installed VERSION against the pin', async () => {
    const t = await io('pnpm-lock.yaml');
    const opts = { ...t.opts, config: { testing: { targets: { full: 'devbox-ssh', devbox: { version: '3.0.0' } } } } };
    expect(await targets.run(['sync'], opts)).toBe(1);
    expect(t.out.at(-1)).toBe('lw test targets: wrote "@launchwrighthq/devbox-client": "github:launchwrighthq/devbox-client#v3.0.0" in the devDependencies of package.json');
    expect(t.err).toEqual(['lw test targets: no devbox client at node_modules/.bin/devbox, and testing.targets.devbox.version is 3.0.0. Run pnpm install.']);
    expect(JSON.parse(await readFile(join(t.root, 'package.json'), 'utf8')).devDependencies).toEqual({ '@launchwrighthq/devbox-client': 'github:launchwrighthq/devbox-client#v3.0.0' });
    await mkdir(join(t.root, 'node_modules', '.bin'), { recursive: true });
    await writeFile(join(t.root, 'node_modules', '.bin', 'devbox'), '');
    await mkdir(join(t.root, 'node_modules', '@launchwrighthq', 'devbox-client'), { recursive: true });
    await writeFile(join(t.root, 'node_modules', '@launchwrighthq', 'devbox-client', 'VERSION'), '2.0.0\n');
    expect(await targets.run(['sync', '--check'], opts)).toBe(1);
    expect(t.err.at(-1)).toBe(
      'lw test targets sync --check: the devbox client at node_modules/@launchwrighthq/devbox-client is 2.0.0, and testing.targets.devbox.version is 3.0.0. Run pnpm install.',
    );
    expect(await targets.run(['sync', '--check', '--no-client'], opts)).toBe(0);
    await writeFile(join(t.root, 'node_modules', '@launchwrighthq', 'devbox-client', 'VERSION'), '3.0.0\n');
    expect(await targets.run(['sync', '--check'], opts)).toBe(0);
    expect(await targets.run(['sync'], opts)).toBe(0);
    expect(t.out.at(-1)).toBe('lw test targets: devbox client node_modules/@launchwrighthq/devbox-client is 3.0.0');
  });

  it('fails --check when package.json pins another tag than testing.targets.devbox.version', async () => {
    const t = await io();
    const opts = { ...t.opts, config: { testing: { targets: { devbox: { version: '3.0.0' } } } } };
    expect(await targets.run(['sync', '--no-client'], opts)).toBe(0);
    await writeFile(join(t.root, 'package.json'), '{ "name": "shop", "devDependencies": { "@launchwrighthq/devbox-client": "github:launchwrighthq/devbox-client#v2.0.0" } }\n');
    expect(await targets.run(['sync', '--check'], opts)).toBe(1);
    expect(t.err[0]).toBe(
      'lw test targets sync --check: package.json has no devDependency "@launchwrighthq/devbox-client": "github:launchwrighthq/devbox-client#v3.0.0". Run lw test targets sync, then npm install.',
    );
  });

  it('pins the default client without targets.devbox, and leaves a project without package.json alone', async () => {
    const t = await io();
    expect(await targets.run(['sync'], t.opts)).toBe(1);
    expect(JSON.parse(await readFile(join(t.root, 'package.json'), 'utf8')).devDependencies).toEqual({ '@launchwrighthq/devbox-client': `github:launchwrighthq/devbox-client#v${MIN_CLIENT_VERSION}` });
    const python = await tmpDir();
    await writeFile(join(python, 'pyproject.toml'), '[project]\nname = "shop"\n');
    await writeFile(join(python, 'uv.lock'), '');
    expect(await targets.run(['sync'], { ...t.opts, cwd: python })).toBe(0);
  });

  it('writes .devbox/config.env, .devbox/steps and .devbox/exclude, and checks them with --check', async () => {
    const t = await io();
    expect(await targets.run(['sync', '--check', '--no-client'], t.opts)).toBe(1);
    expect(t.err).toEqual([
      'lw test targets sync --check: .devbox/config.env differs from the config. Run lw test targets sync and commit the file.',
      'lw test targets sync --check: .devbox/steps differs from the test folders, the manifests or the config. Run lw test targets sync and commit the file.',
      'lw test targets sync --check: .devbox/exclude is missing, and devbox refuses to sync without it. Run lw test targets sync and commit the file.',
    ]);
    expect(await targets.run(['sync', '--no-client'], t.opts)).toBe(0);
    expect(t.out).toEqual(['lw test targets: wrote .devbox/config.env', 'lw test targets: wrote .devbox/steps', 'lw test targets: wrote .devbox/exclude']);
    const written = await readFile(join(t.root, '.devbox', 'config.env'), 'utf8');
    expect(written).toContain('DEVBOX_SETUP_INPUTS=package-lock.json\n');
    expect(written).not.toContain('DEVBOX_SETUP=');
    // devbox writes the reach map beside the generated files.
    await writeFile(join(t.root, '.devbox', 'reach.json'), '{}\n');
    expect(await targets.run(['sync', '--check', '--no-client'], t.opts)).toBe(0);
    expect(await targets.run(['sync', '--no-client'], t.opts)).toBe(0);
    expect(await readFile(join(t.root, '.devbox', 'reach.json'), 'utf8')).toBe('{}\n');
    expect(t.out.slice(-2)).toEqual(['lw test targets: .devbox/config.env is up to date', 'lw test targets: .devbox/steps is up to date']);
  });

  it('writes a step per ci.gate step of the config and fails --check after a gate edit', async () => {
    const t = await io();
    const withGate = (cmd: string): TestCommandOptions => ({ ...t.opts, config: { ...config, ci: { gate: [{ name: 'lint', cmd }] } } });
    expect(await targets.run(['sync', '--no-client'], withGate('tools/lint.sh'))).toBe(0);
    expect(await readFile(join(t.root, '.devbox', 'steps'), 'utf8')).toContain('\nlint -- tools/lint.sh\n');
    expect(await targets.run(['sync', '--check', '--no-client'], withGate('tools/lint.sh'))).toBe(0);
    expect(await targets.run(['sync', '--check', '--no-client'], withGate('tools/lint.sh --all'))).toBe(1);
  });

  it('leaves a .devbox/steps that the project wrote whole and says how to adopt the generated steps', async () => {
    const t = await io();
    await mkdir(join(t.root, '.devbox'), { recursive: true });
    const own = 'test runner=vitest -- vitest run\n';
    await writeFile(join(t.root, '.devbox', 'steps'), own);
    expect(await targets.run(['sync', '--no-client'], t.opts)).toBe(0);
    expect(await readFile(join(t.root, '.devbox', 'steps'), 'utf8')).toBe(own);
    expect(t.out[1]).toContain('the project wrote .devbox/steps, so sync leaves it');
    expect(await targets.run(['sync', '--check', '--no-client'], t.opts)).toBe(0);
  });

  it('exits 2 with the usage for an unknown word', async () => {
    const t = await io();
    await mkdir(join(t.root, '.devbox'), { recursive: true });
    expect(await targets.run(['nope'], t.opts)).toBe(2);
    expect(t.err).toEqual(['lw test targets: unknown word nope', 'usage: lw test targets list | sync [--check] [--no-client]']);
  });

  it.each([
    [['sync', '--nope'], '--nope'],
    [['list', '--check'], '--check'],
  ])('exits 2 with the usage for the unknown flag of %j', async (args, flag) => {
    const t = await io();
    expect(await targets.run(args, t.opts)).toBe(2);
    expect(t.err[0]).toMatch(new RegExp(`^lw test targets: Unknown option '${flag}'`));
    expect(t.err.slice(1)).toEqual(['usage: lw test targets list | sync [--check] [--no-client]']);
    expect(existsSync(join(t.root, '.devbox'))).toBe(false);
  });

  it('exits 2 for a word after sync and writes nothing', async () => {
    const t = await io();
    expect(await targets.run(['sync', 'extra', '--check'], t.opts)).toBe(2);
    expect(t.err).toEqual(['lw test targets: unknown word sync extra', 'usage: lw test targets list | sync [--check] [--no-client]']);
    expect(existsSync(join(t.root, '.devbox'))).toBe(false);
  });
});
