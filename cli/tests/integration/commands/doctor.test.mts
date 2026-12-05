// `lw doctor` runs pnpm, uv, docker and git as child processes.
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { landChecks, strayFilesCheck } from '../../../src/commands/doctor.mts';
import { main } from '../../../src/main.mts';
import { capture, temp } from '../../support/cli.mts';

const fixtures = fileURLToPath(new URL('../../../fixtures', import.meta.url));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}

describe('lw doctor checks', () => {
  it('checks core.hooksPath and receive.denyCurrentBranch for the land flow', async () => {
    // Only the repository config counts, not a hooksPath in the user's global git config.
    vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    const root = await temp();
    git(root, 'init', '-q');
    expect(await landChecks(root)).toEqual([{ name: 'land', status: 'skip', detail: 'no .githooks/push-to-checkout; lw harness sync writes it' }]);
    await mkdir(join(root, '.githooks'));
    await writeFile(join(root, '.githooks', 'push-to-checkout'), '#!/bin/sh\n');
    await chmod(join(root, '.githooks', 'push-to-checkout'), 0o755);
    let checks = await landChecks(root);
    expect(checks.map((c) => `${c.name} ${c.status}`)).toEqual(['land hooks fail', 'land push fail']);
    expect(checks[0]!.detail).toContain('git config core.hooksPath .githooks');
    git(root, 'config', 'core.hooksPath', '.githooks');
    git(root, 'config', 'receive.denyCurrentBranch', 'updateInstead');
    checks = await landChecks(root);
    expect(checks.map((c) => `${c.name} ${c.status}`)).toEqual(['land hooks ok', 'land push ok']);
  });

  it('warns on terraform state, tfvars, env backups and .local/secrets/ that git does not ignore', async () => {
    const root = await temp();
    expect((await strayFilesCheck(root)).status).toBe('skip');
    git(root, 'init', '-q');
    await writeFile(join(root, '.gitignore'), 'ignored.tfstate\n');
    await writeFile(join(root, 'ignored.tfstate'), '{}');
    expect((await strayFilesCheck(root)).status).toBe('ok');
    await mkdir(join(root, 'infra', '.local', 'secrets'), { recursive: true });
    for (const file of ['infra/terraform.tfstate', 'infra/terraform.tfstate.backup', 'infra/prod.tfvars', '.env.production.live.bak', 'infra/.local/secrets/key']) await writeFile(join(root, file), 'x');
    const check = await strayFilesCheck(root);
    expect(check.status).toBe('warn');
    for (const file of ['infra/terraform.tfstate', 'infra/terraform.tfstate.backup', 'infra/prod.tfvars', '.env.production.live.bak', 'infra/.local/secrets/key']) expect(check.detail).toContain(file);
    expect(check.detail).not.toContain('ignored.tfstate');
  });

  it('prints each check and exits 1 on a failed one', async () => {
    const root = await temp();
    const home = await temp();
    await writeFile(join(root, 'launchwright.config.ts'), 'export default {};\n');
    await writeFile(join(root, '.npmrc'), '@launchwrighthq:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${LW_DOCTOR_TEST_UNSET}\n');
    const io = capture();
    expect(await main(['doctor'], { cwd: root, home })).toBe(1);
    const text = io.out.join('');
    expect(text).toContain('land skip: the project is not in a git checkout');
    expect(text).toContain('codex trust skip:');
    expect(text).toContain('packages fail: LW_DOCTOR_TEST_UNSET is not set');
  });

  it('reports the project root from inside a project', async () => {
    const project = join(fixtures, 'project');
    const io = capture();
    const home = await temp();
    expect(await main(['doctor'], { cwd: join(project, 'apps', 'api'), home })).toBe(0);
    expect(io.out.join('')).toContain(`project ${project}`);
  });
});
