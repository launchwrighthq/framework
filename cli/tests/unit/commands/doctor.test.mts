import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codexTrustCheck, devboxEnvCheck, packagesCheck } from '../../../src/commands/doctor.mts';
import { temp } from '../../support/cli.mts';

describe('lw doctor checks', () => {
  it('counts the Codex trust records of each hooks.json entry', async () => {
    const root = await temp();
    const home = await temp();
    expect((await codexTrustCheck(root, home, {})).status).toBe('skip');
    await mkdir(join(root, '.codex'));
    const hooks = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'a' }, { type: 'command', command: 'b' }] }], SessionStart: [{ hooks: [{ type: 'command', command: 'c' }] }] } };
    await writeFile(join(root, '.codex', 'hooks.json'), JSON.stringify(hooks));
    await mkdir(join(home, '.codex'));
    const file = join(root, '.codex', 'hooks.json');
    await writeFile(join(home, '.codex', 'config.toml'), `[hooks.state."${file}:pre_tool_use:0:0"]\ntrusted_hash = "sha256:x"\n\n[hooks.state."${file}:session_start:0:0"]\ntrusted_hash = "sha256:y"\n`);
    let check = await codexTrustCheck(root, home, {});
    expect(check.status).toBe('fail');
    expect(check.detail).toContain('2 of 3 hook entries');
    await writeFile(join(home, '.codex', 'config.toml'), `${await readFile(join(home, '.codex', 'config.toml'), 'utf8')}\n[hooks.state."${file}:pre_tool_use:0:1"]\ntrusted_hash = "sha256:z"\n`);
    check = await codexTrustCheck(root, home, { CODEX_HOME: join(home, '.codex') });
    expect(check.status).toBe('ok');
  });

  it('checks that .devbox.env exists with mode 0600 when the project runs tests on devbox', async () => {
    const root = await temp();
    expect((await devboxEnvCheck(root, null)).status).toBe('skip');
    await mkdir(join(root, '.devbox'));
    await writeFile(join(root, '.devbox', 'config.env'), 'DEVBOX_PROJECT=shop\n');
    expect(await devboxEnvCheck(root, null)).toMatchObject({ status: 'fail', detail: expect.stringContaining('no .devbox.env') });
    const file = join(root, '.devbox.env');
    await writeFile(file, 'DEVBOX_GATE_PASSWORD=fake-gate-password\n', { mode: 0o644 });
    await chmod(file, 0o644);
    const open = await devboxEnvCheck(root, null);
    expect(open).toMatchObject({ status: 'fail', detail: expect.stringContaining('mode 0644') });
    expect(JSON.stringify(open)).not.toContain('fake-gate-password');
    await chmod(file, 0o600);
    expect(await devboxEnvCheck(root, null)).toMatchObject({ status: 'ok', detail: `${file} has mode 0600` });
  });

  it('takes the .devbox.env of the main checkout for a worktree without its own', async () => {
    const root = await temp();
    const main = await temp();
    await mkdir(join(root, '.devbox'));
    await writeFile(join(root, '.devbox', 'config.env'), 'DEVBOX_PROJECT=shop\n');
    await writeFile(join(main, '.devbox.env'), 'DEVBOX_TARGETS=lan1\n');
    await chmod(join(main, '.devbox.env'), 0o600);
    expect(await devboxEnvCheck(root, main)).toMatchObject({ status: 'ok', detail: `${join(main, '.devbox.env')} has mode 0600` });
  });

  it('passes a project with no registry mapping because npmjs.com needs no token', async () => {
    const root = await temp();
    const home = await temp();
    expect(await packagesCheck(root, home, {})).toMatchObject({ status: 'ok', detail: expect.stringContaining('npmjs.com') });
  });

  it('warns when .npmrc still maps the scope to GitHub Packages', async () => {
    const root = await temp();
    const home = await temp();
    await writeFile(join(root, '.npmrc'), '@launchwrighthq:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${LW_PACKAGES_TOKEN}\n');
    expect(await packagesCheck(root, home, { LW_PACKAGES_TOKEN: 'set' })).toMatchObject({ status: 'warn', detail: expect.stringContaining('delete its @launchwrighthq lines') });
  });

  it('checks the token variable of a mirror registry and never prints its value', async () => {
    const root = await temp();
    const home = await temp();
    await writeFile(join(root, '.npmrc'), '@launchwrighthq:registry=https://npm.mirror.test\n//npm.mirror.test/:_authToken=${MIRROR_TOKEN}\n');
    expect(await packagesCheck(root, home, {})).toMatchObject({ status: 'fail', detail: expect.stringContaining('MIRROR_TOKEN is not set') });
    const ok = await packagesCheck(root, home, { MIRROR_TOKEN: 'secret-value-123' });
    expect(ok.status).toBe('ok');
    expect(JSON.stringify(ok)).not.toContain('secret-value-123');
    await writeFile(join(root, '.npmrc'), '@launchwrighthq:registry=https://npm.mirror.test/\n//npm.mirror.test/:_authToken=literal-value\n');
    const literal = await packagesCheck(root, home, {});
    expect(literal.status).toBe('warn');
    expect(JSON.stringify(literal)).not.toContain('literal-value');
  });
});
