// The devbox targets against devbox-stub.sh, a scripted client that exits with the strict codes
// of devbox 4.15.0 and answers devbox result --json. The
// stub runs under bash, as the drivers start the real client.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runContract } from '@launchwrighthq/kernel/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { DevboxRunpodTarget } from '../../../../src/drivers/target/devbox-runpod.mts';
import { DevboxSshTarget } from '../../../../src/drivers/target/devbox-ssh.mts';
import type { TestTarget } from '../../../../src/drivers/target/contract.mts';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';
import { type TargetScenario, targetSuite } from '../../../../src/testing/contract.mts';
import { type StubClient, stubClient } from '../../../support/devbox-stub.mts';

let root = '';
let stub: StubClient;
const FAILED = 'modules/a/ts/tests/unit/a.test.mts';
const GREEN = 'devbox: green (1 steps: 1 ran, 0 carried)\n';

beforeEach(async () => {
  root = await tmpDir();
  stub = await stubClient(root);
});

async function arrange(target: TestTarget, s: TargetScenario): Promise<TestTarget> {
  if (s === 'green') {
    await stub.script({ stdout: 'lw test: report\ndevbox: green (1 steps: 1 ran, 0 carried)\n' });
  } else if (s === 'red') {
    await stub.script({ stdout: 'lw test: report\ndevbox: red (test failed: 1 files)\n', code: 1, failed: [FAILED] });
  } else if (s === 'unreachable') {
    await stub.script({ stderr: 'devbox verify: devbox is unreachable. Use devbox verify --local to run here.\n', code: 67 });
  } else {
    await stub.script({ local: true });
  }
  return target;
}

for (const [name, make, verifyArgs] of [
  ['devbox-ssh', () => new DevboxSshTarget({ target: 'lan1' }), ['--target', 'lan1']],
  ['devbox-runpod', () => new DevboxRunpodTarget({ cpus: 8 }), ['--target', 'runpod']],
] as const) {
  describe(`${name} target on the stub client`, () => {
    runContract(targetSuite({ cwd: () => root, arrange }), make);

    it('runs nothing here when the checkout has no .devbox.env', async () => {
      await stub.script({ local: true });
      const r = await make().run(['--all'], { cwd: root, onLine: () => undefined });
      expect(r).toMatchObject({ kind: 'infra', code: 'devbox-64' });
      expect(await stub.ranLocally()).toBe(false);
    });

    it('runs devbox verify with strict mode on and no lw test arguments', async () => {
      await stub.script({ stdout: GREEN });
      await make().run(['--all'], { cwd: root, onLine: () => undefined });
      const env = await stub.env();
      expect(env).toMatchObject({ DEVBOX_STRICT: '1' });
      expect(env).not.toHaveProperty('LW_TEST_ARGS');
    });

    it('names its devbox target with --target', async () => {
      await stub.script({ stdout: GREEN });
      await make().run(['--all'], { cwd: root, onLine: () => undefined });
      expect(await stub.args()).toEqual(verifyArgs);
    });

    it('exits 1 for a red run with an infra line and keeps the warning and the failed files', async () => {
      await stub.script({ stdout: 'devbox: red (test failed: 1 files)\n', stderr: '::devbox-infra::oom\n', code: 1, failed: [FAILED] });
      const r = await make().run(['--all'], { cwd: root, onLine: () => undefined });
      expect(r).toMatchObject({ kind: 'ran', code: 1, record: { status: 'red', files: [{ path: FAILED, status: 'fail' }], warnings: ['devbox step test failed with code 1: devbox result --log test', 'devbox infra: oom. The test result may not hold; run again.'] } });
    });

    it('names a cancel by a newer gate of the checkout by its infra line', async () => {
      await stub.script({ stderr: 'devbox verify: cancelled by a newer gate of this checkout (pid 41)\n::devbox-infra::cancelled\n', code: 79 });
      const r = await make().run(['--all'], { cwd: root, onLine: () => undefined });
      expect(r).toMatchObject({ kind: 'infra', code: 'cancelled' });
    });

    it('gives no-record when devbox result finds no record of the gate', async () => {
      await stub.script({ stdout: GREEN, norecord: true });
      const r = await make().run(['--all'], { cwd: root, onLine: () => undefined });
      expect(r).toMatchObject({ kind: 'infra', code: 'no-record' });
    });
  });
}

describe('the devbox client version', () => {
  it('refuses a devbox 2.0.0 client on protocol 2, which a protocol 4 host refuses', async () => {
    await stub.script({ version: '2.0.0', protocol: 2, stdout: GREEN });
    const r = await new DevboxSshTarget({}).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'infra', code: 'client-version' });
    expect(r.kind === 'infra' && r.message).toContain('2.0.0 on protocol 2; lw test needs 4.15.0 or a later 4.x release on protocol 4');
    await expect(stub.env()).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('runs the client of the main checkout from a linked worktree without node_modules', async () => {
    const tree = join(root, '.claude', 'worktrees', 'w1');
    await mkdir(join(root, '.git', 'worktrees', 'w1'), { recursive: true });
    await writeFile(join(root, '.git', 'worktrees', 'w1', 'commondir'), '../..\n');
    await mkdir(tree, { recursive: true });
    await writeFile(join(tree, '.git'), `gitdir: ${join(root, '.git', 'worktrees', 'w1')}\n`);
    await stub.script({ stdout: GREEN });
    const r = await new DevboxSshTarget({}).run(['--all'], { cwd: tree, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'ran', code: 0 });
    expect(await stub.env()).toMatchObject({ DEVBOX_STRICT: '1', PWD: tree });
  });

  it('refuses a devbox 6.2.0 client on protocol 7 although its release number is above 1.0.0', async () => {
    await stub.script({ version: '6.2.0', protocol: 7, stdout: GREEN });
    const r = await new DevboxSshTarget({}).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'infra', code: 'client-version' });
    expect(r.kind === 'infra' && r.message).toContain('lw test targets sync');
    await expect(stub.env()).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
