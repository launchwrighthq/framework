import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { selectionScript } from '../../../../src/drivers/target/devbox-client.mts';
import { DevboxRunpodTarget } from '../../../../src/drivers/target/devbox-runpod.mts';
import { DevboxSshTarget } from '../../../../src/drivers/target/devbox-ssh.mts';
import { encodeRecordLine } from '../../../../src/services/report.mts';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';
import { scenarioRecord } from '../../../../src/testing/contract.mts';
import { scriptedExec } from '../../../support/scripted-exec.mts';

/** A project root with an empty client file at node_modules/.bin/devbox, where the package manager puts it. */
async function project(): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, 'node_modules', '.bin'), { recursive: true });
  await writeFile(join(root, 'node_modules', '.bin', 'devbox'), '');
  return root;
}

/** The `devbox result --json` line of a gate whose steps are `steps`. */
function resultLine(steps: Array<{ name: string; outcome: string; code: number; failed_files: string[] }>): string {
  return JSON.stringify({ run: 'r1', at: null, client: '4.15.0', branch: 'main', commit: 'abc', target: 'lan1', scope: 'full', complete: true, steps });
}

const GREEN_RESULT = resultLine([{ name: 'test', outcome: 'pass', code: 0, failed_files: [] }]);

/** A client of `version`: `devbox verify` prints a green verdict and `devbox result --json` a green record. */
function client(version = '4.15.0', protocol = 4) {
  return scriptedExec((_cmd, args) =>
    args[1] === 'version' ? { lines: [`devbox ${version}`, `protocol ${protocol}`] } : args[1] === 'verify' ? { lines: ['devbox: green (1 steps: 1 ran, 0 carried)'] } : { lines: [GREEN_RESULT] },
  );
}

/** A 4.15.0 client whose `devbox run` prints `answer`. */
function selectionClient(answer: { lines: string[]; code?: number }) {
  return scriptedExec((_cmd, args) => (args[1] === 'version' ? { lines: ['devbox 4.15.0', 'protocol 4'] } : answer));
}

describe('devbox targets', () => {
  it('passes --target and DEVBOX_STRICT=1 per driver', async () => {
    const root = await project();
    const ssh = client();
    await new DevboxSshTarget({ target: 'lan1' }, { exec: ssh }).run(['--all'], { cwd: root, onLine: () => undefined });
    const runpod = client();
    await new DevboxRunpodTarget({}, { exec: runpod }).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(ssh.calls.map((c) => c.args.slice(1))).toEqual([['version'], ['verify', '--target', 'lan1'], ['result', '--json']]);
    expect(ssh.calls[1]?.env).toMatchObject({ DEVBOX_STRICT: '1' });
    expect(ssh.calls[1]?.env).not.toHaveProperty('LW_TEST_ARGS');
    expect(runpod.calls.map((c) => c.args.slice(1))).toEqual([['version'], ['verify', '--target', 'runpod'], ['result', '--json']]);
    expect(runpod.calls[1]?.env).toMatchObject({ DEVBOX_STRICT: '1' });
  });

  it('leaves the choice to devbox and rents nothing when the config names no target', async () => {
    const root = await project();
    const exec = client();
    await new DevboxSshTarget({}, { exec }).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(exec.calls[1]?.args.slice(1)).toEqual(['verify']);
    expect(exec.calls[1]?.env).toMatchObject({ DEVBOX_RENT: '' });
  });

  it('runs devbox verify for the gate words of lw verify and drops --base', async () => {
    const root = await project();
    const exec = client();
    const r = await new DevboxSshTarget({ target: 'lan1' }, { exec }).run(['--gate', '--base', 'main'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'ran', code: 0 });
    expect(exec.calls.map((c) => c.args.slice(1))).toEqual([['version'], ['verify', '--target', 'lan1'], ['result', '--json']]);
  });

  it('runs a package as its --step names, a test file as --file, and --failed as it is', async () => {
    const root = await project();
    await mkdir(join(root, '.devbox'));
    await writeFile(join(root, '.devbox', 'steps'), 'ts:a runner=vitest dir=modules/a/ts/ -- vitest run\npy:a runner=pytest dir=modules/a/py/ -- pytest\n');
    const file = join('modules', 'a', 'ts', 'tests', 'unit', 'a.test.mts');
    await mkdir(join(root, 'modules', 'a', 'ts', 'tests', 'unit'), { recursive: true });
    await writeFile(join(root, file), '');
    const words = async (args: string[]): Promise<string[] | undefined> => {
      const exec = client();
      await new DevboxSshTarget({ target: 'lan1' }, { exec }).run(args, { cwd: root, onLine: () => undefined });
      return exec.calls[1]?.args.slice(1);
    };
    expect(await words(['modules/a'])).toEqual(['verify', '--target', 'lan1', '--step', 'ts:a', '--step', 'py:a']);
    expect(await words([join(root, file)])).toEqual(['verify', '--target', 'lan1', '--file', file]);
    expect(await words(['--failed'])).toEqual(['verify', '--target', 'lan1', '--failed']);
  });

  it('prints the plan of devbox verify for the same words and reads no record', async () => {
    const root = await project();
    const exec = client();
    const lines: string[] = [];
    const r = await new DevboxSshTarget({ target: 'lan1' }, { exec }).plan(['--failed'], { cwd: root, onLine: (l) => lines.push(l) });
    expect(r).toEqual({ kind: 'ran', code: 0 });
    expect(lines).toEqual(['devbox: green (1 steps: 1 ran, 0 carried)']);
    expect(exec.calls.map((c) => c.args.slice(1))).toEqual([['version'], ['verify', '--target', 'lan1', '--plan', '--failed']]);
  });

  it('refuses the plan of a run with a runner flag, which devbox does not select', async () => {
    const root = await project();
    const exec = client();
    const plan = new DevboxSshTarget({ target: 'lan1' }, { exec }).plan(['--tier', 'unit', '--repeat', '3'], { cwd: root, onLine: () => undefined });
    await expect(plan).rejects.toThrow(/--tier.*Add --direct/);
    expect(exec.calls).toEqual([]);
  });

  it('runs one command through devbox run with bash and gives its exit code', async () => {
    const root = await project();
    const exec = selectionClient({ lines: ['typecheck ok'], code: 3 });
    const lines: string[] = [];
    const r = await new DevboxRunpodTarget({}, { exec }).exec('pnpm -r typecheck', { cwd: root, onLine: (l) => lines.push(l) });
    expect(r).toEqual({ kind: 'ran', code: 3 });
    expect(lines).toEqual(['typecheck ok']);
    expect(exec.calls[1]?.args.slice(1)).toEqual(['run', '--target', 'runpod', '--', 'bash', '-c', 'pnpm -r typecheck']);
    expect(exec.calls[1]?.env).toMatchObject({ DEVBOX_STRICT: '1' });
  });

  it('names an infra result when devbox run of a command exits with a strict code', async () => {
    const root = await project();
    const exec = selectionClient({ lines: ['no target answered'], code: 67 });
    const r = await new DevboxSshTarget({}, { exec }).exec('true', { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'infra', code: 'unreachable' });
  });

  it('runs a selection with a runner flag through devbox run and takes the record line', async () => {
    const root = await project();
    const exec = selectionClient({ lines: ['lw test: red', encodeRecordLine(scenarioRecord('red'))], code: 1 });
    const r = await new DevboxSshTarget({ target: 'lan1', command: 'pnpm lw-test' }, { exec }).run(['cache', '--seed', '11'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'ran', code: 1, record: { status: 'red', target: 'devbox-ssh' } });
    expect(exec.calls[1]?.args.slice(1)).toEqual(['run', '--target', 'lan1', '--', 'sh', '-c', selectionScript('pnpm lw-test', ['cache', '--seed', '11'])]);
    expect(exec.calls[1]?.env).toMatchObject({ DEVBOX_STRICT: '1', DEVBOX_RENT: '' });
  });

  it('runs a runner flag with npx lw test when the config names no command', async () => {
    const root = await project();
    const exec = selectionClient({ lines: [encodeRecordLine(scenarioRecord('green'))] });
    await new DevboxSshTarget({}, { exec }).run(['cache', '--tier', 'unit'], { cwd: root, onLine: () => undefined });
    expect(exec.calls[1]?.args.at(-1)).toContain('exec npx lw test --direct --args-from-env');
  });

  it('sends a path inside the project as a path relative to the workspace', async () => {
    const root = await project();
    const exec = selectionClient({ lines: [encodeRecordLine(scenarioRecord('green'))] });
    const outside = join(await tmpDir(), 'b.test.mts');
    await new DevboxSshTarget({}, { exec }).run([join(root, 'modules', 'a', 'a.test.mts'), outside, root, '--stress'], { cwd: root, onLine: () => undefined });
    expect(exec.calls[1]?.args.at(-1)).toBe(selectionScript('npx lw test', [join('modules', 'a', 'a.test.mts'), outside, '.', '--stress']));
  });

  it('names an infra result when devbox run exits with a strict code and no record', async () => {
    const root = await project();
    const exec = selectionClient({ lines: ['devbox: no target answered'], code: 67 });
    const r = await new DevboxSshTarget({}, { exec }).run(['cache', '--tier', 'unit'], { cwd: root, onLine: () => undefined });
    expect(r).toEqual({ kind: 'infra', code: 'unreachable', message: 'devbox run exited 67: devbox: no target answered' });
  });

  it('quotes each word of the selection script for sh', () => {
    expect(selectionScript('npx lw test', ["it's", '$HOME'])).toBe(
      `if [ -f uv.lock ]; then uv sync --all-packages --frozen --quiet; fi && LW_TEST_ARGS='["it'\\''s","$HOME"]' exec npx lw test --direct --args-from-env`,
    );
  });

  it('refuses a target name that devbox keeps for a rented target', () => {
    expect(() => new DevboxSshTarget({ target: 'runpod' })).toThrow(/devbox-runpod target/);
  });

  it('refuses a devbox 6.2.0 client on protocol 7, which a protocol 4 host refuses', async () => {
    const root = await project();
    const exec = client('6.2.0', 7);
    const r = await new DevboxSshTarget({}, { exec }).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'infra', code: 'client-version' });
    expect(r.kind === 'infra' && r.message).toContain('6.2.0 on protocol 7');
    expect(exec.calls.map((c) => c.args[1])).toEqual(['version']);
  });

  it('refuses a client that prints no protocol line', async () => {
    const root = await project();
    const exec = scriptedExec((_cmd, args) => (args[1] === 'version' ? { lines: ['devbox 3.4.0'] } : { lines: [] }));
    const r = await new DevboxSshTarget({}, { exec }).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'infra', code: 'client-version' });
    expect(exec.calls.map((c) => c.args[1])).toEqual(['version']);
  });

  it('refuses a pre-release client such as 3.0.0-rc1', async () => {
    const root = await project();
    const exec = client('3.0.0-rc1');
    const r = await new DevboxSshTarget({}, { exec }).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'infra', code: 'client-version' });
    expect(exec.calls.map((c) => c.args[1])).toEqual(['version']);
  });

  it('refuses a client older than the pinned version', async () => {
    const root = await project();
    const r = await new DevboxSshTarget({}, { exec: client('4.0.0', 4) }).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'infra', code: 'client-version' });
    expect(r.kind === 'infra' && r.message).toContain('4.15.0 or a later 4.x release on protocol 4');
  });

  it('runs a later release of the pinned major on the same protocol', async () => {
    const root = await project();
    const exec = client('3.5.0', 3);
    const r = await new DevboxSshTarget({ version: '3.4.0' }, { exec }).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'ran', code: 0 });
  });

  it('refuses a client of the next major, which speaks another protocol', async () => {
    const root = await project();
    const exec = client('4.0.0', 4);
    const r = await new DevboxSshTarget({ version: '3.4.0' }, { exec }).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'infra', code: 'client-version' });
    expect(exec.calls.map((c) => c.args[1])).toEqual(['version']);
  });

  it('gives no-client and names pnpm install when no client is installed', async () => {
    const exec = client();
    const r = await new DevboxSshTarget({}, { exec }).run(['--all'], { cwd: await tmpDir(), onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'infra', code: 'no-client' });
    expect(r.kind === 'infra' && r.message).toContain('"@launchwrighthq/devbox-client": "github:launchwrighthq/devbox-client#v4.15.0" in devDependencies; then run pnpm install');
    expect(exec.calls).toEqual([]);
  });

  it('streams every output line of devbox verify and none of devbox result', async () => {
    const root = await project();
    const red = resultLine([{ name: 'ts:a', outcome: 'fail', code: 1, failed_files: ['modules/a/ts/tests/unit/a.test.mts'] }]);
    const exec = scriptedExec((_cmd, args) =>
      args[1] === 'version' ? { lines: ['devbox 4.15.0', 'protocol 4'] } : args[1] === 'verify' ? { lines: ['==> workspace', 'devbox: red (test failed: 1 files)'], code: 1 } : { lines: [red] },
    );
    const lines: string[] = [];
    const r = await new DevboxSshTarget({}, { exec }).run(['--all'], { cwd: root, onLine: (l) => lines.push(l) });
    expect(lines).toEqual(['==> workspace', 'devbox: red (test failed: 1 files)']);
    expect(r).toMatchObject({ kind: 'ran', code: 1, record: { target: 'devbox-ssh', files: [{ path: 'modules/a/ts/tests/unit/a.test.mts', status: 'fail' }] } });
  });

  it('asks devbox result nothing when devbox verify exits with a devbox code', async () => {
    const root = await project();
    const exec = scriptedExec((_cmd, args) => (args[1] === 'version' ? { lines: ['devbox 4.15.0', 'protocol 4'] } : { lines: ['devbox verify: no target can take this gate.'], code: 72 }));
    const r = await new DevboxSshTarget({}, { exec }).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(r).toMatchObject({ kind: 'infra', code: 'devbox-72' });
    expect(exec.calls.map((c) => c.args[1])).toEqual(['version', 'verify']);
  });
});
