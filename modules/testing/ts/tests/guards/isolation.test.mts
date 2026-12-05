import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { FileResult } from '../../src/services/record.mts';
import { type WorkerReport, workerCount } from '../../src/services/workers.mts';
import { type RunSummary, workerLine } from '../../src/vitest/services/reporter.mts';
import { type SandboxRun, runSandbox } from '../support/sandbox.mts';

const FILES: Record<string, string> = {
  'module.toml': 'name = "sandbox"\n\n[testing]\nbinaries = ["git>=2"]\n\n[testing.live]\nstripe = ["api.stripe.test"]\n',
  'fixtures/http/example/refund.json': JSON.stringify({ exchanges: [{ request: { url: 'https://api.example.com/v1/refunds' } }] }),
  'ts/src/a.mts': 'export const a = 1;\n',
  'ts/src/data.txt': 'hello\n',
  'ts/src/data.mts': `import { readFileSync } from 'node:fs';
export function readData(): string {
  return readFileSync(new URL('./data.txt', import.meta.url), 'utf8');
}
`,
  'ts/tests/unit/spawn.test.mts': `import { execFileSync, fork, spawn } from 'node:child_process';
import { expect, it } from 'vitest';
const PROCESS = expect.objectContaining({ code: 'testing.process', message: expect.stringContaining('tests/integration/') });
it('blocks git in a unit file', () => {
  expect(() => spawn('git', ['status'])).toThrow(PROCESS);
  expect(() => execFileSync('node', ['-v'])).toThrow(PROCESS);
  expect(() => fork('x.mjs')).toThrow(PROCESS);
});
`,
  'fixtures/bin/rsync': '#!/bin/sh\nexit 0\n',
  'ts/tests/integration/spawn.test.mts': `import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';
it('runs node and the listed binaries only', () => {
  expect(spawnSync(process.execPath, ['-e', '']).status).toBe(0);
  expect(spawnSync('git', ['--version']).status).toBe(0);
  expect(() => spawnSync('rsync', ['--version'])).toThrow(
    expect.objectContaining({ code: 'testing.process', message: expect.stringContaining('module.toml [testing] binaries') }),
  );
  // testing.binaries (LW_TEST_BINARIES) holds the binaries of a root without module.toml only.
  expect(() => spawnSync('true', [])).toThrow(expect.objectContaining({ code: 'testing.process' }));
});
it('runs a stub from fixtures/ of the module without a listed binary', () => {
  expect(() => spawnSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'bin', 'rsync'), [])).not.toThrow();
});
`,
  'ts/tests/integration/stub.test.mts': `import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
it('runs a stub in its temp folder and a binary of node_modules', () => {
  const stub = join(tmpdir(), 'rsync');
  writeFileSync(stub, '#!/bin/sh\\necho stub\\n');
  chmodSync(stub, 0o755);
  expect(spawnSync(stub, []).stdout.toString()).toBe('stub\\n');
  const bin = join(process.cwd(), 'node_modules', '.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'rsync'), '#!/bin/sh\\necho tool\\n');
  chmodSync(join(bin, 'rsync'), 0o755);
  expect(spawnSync(join(bin, 'rsync'), []).stdout.toString()).toBe('tool\\n');
  expect(() => spawnSync('rsync', ['--version'])).toThrow(expect.objectContaining({ code: 'testing.process' }));
});
`,
  'ts/tests/unit/write.test.mts': `import { writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
const FS = expect.objectContaining({ code: 'testing.fs' });
it('blocks a write outside the worker root', async () => {
  expect(() => writeFileSync(join(process.cwd(), 'out.txt'), 'x')).toThrow(FS);
  await expect(writeFile(join(process.cwd(), 'out.txt'), 'x')).rejects.toThrow(FS);
  writeFileSync(join(tmpdir(), 'inside.txt'), 'x');
});
`,
  'ts/tests/unit/read.test.mts': `import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readData } from '../../src/data.mts';
it('blocks a read of a source file', () => {
  expect(() => readFileSync(new URL('../../src/a.mts', import.meta.url), 'utf8')).toThrow(
    expect.objectContaining({ code: 'testing.fs', message: expect.stringContaining('tests/guards/') }),
  );
});
it('lets product code read its own data file', () => {
  expect(readData()).toBe('hello\\n');
});
`,
  'ts/tests/unit/service-port.test.mts': `import net from 'node:net';
import { expect, it } from 'vitest';
it('refuses the port of a test service', () => {
  expect(() => net.connect(1, '127.0.0.1')).toThrow(
    expect.objectContaining({ code: 'testing.network', message: expect.stringContaining('tests/integration/') }),
  );
});
`,
  'ts/tests/integration/service-port.test.mts': `import net from 'node:net';
import { expect, it } from 'vitest';
it('reaches the port of a test service', () => {
  expect(() => {
    const socket = net.connect(1, '127.0.0.1');
    socket.on('error', () => undefined);
    socket.destroy();
  }).not.toThrow();
});
`,
  'ts/tests/unit/interval.test.mts': `import { it } from 'vitest';
it('leaves an interval open', () => {
  setInterval(() => undefined, 1000);
});
`,
  'ts/tests/unit/owner-loop.test.mts': `import { afterAll, beforeAll, it } from 'vitest';
let kick!: () => void;
let armed!: () => void;
let timer: ReturnType<typeof setTimeout> | undefined;
beforeAll(() => {
  void new Promise<void>((resolve) => (kick = resolve)).then(() => {
    timer = setTimeout(() => undefined, 60_000);
    armed();
  });
});
afterAll(() => clearTimeout(timer));
it('lets a loop of beforeAll set its next timer', async () => {
  const done = new Promise<void>((resolve) => (armed = resolve));
  kick();
  await done;
});
`,
  'ts/tests/unit/chain.test.mts': `import { it } from 'vitest';
it('leaves the timer of its own promise chain open', async () => {
  await Promise.resolve().then(() => setTimeout(() => undefined, 60_000));
});
`,
  'ts/tests/unit/listener.test.mts': `import { it } from 'vitest';
it('leaves a process listener open', () => {
  process.on('SIGUSR2', () => undefined);
});
`,
  'ts/tests/unit/leak.dom.test.tsx': `import { it } from 'vitest';
it('leaves a node in the body', () => {
  document.body.appendChild(document.createElement('div'));
});
`,
  'ts/tests/unit/clean.dom.test.tsx': `import { expect, it } from 'vitest';
it('removes its own node from the body', () => {
  const node = document.body.appendChild(document.createElement('div'));
  node.remove();
  expect(document.body.childNodes).toHaveLength(0);
});
`,
  'ts/package.json': '{ "name": "@sandbox/mod", "type": "module", "dependencies": { "@solidjs/testing-library": "*", "solid-js": "*" } }\n',
  'ts/tests/vitest.plugins.mts': `import solid from 'vite-plugin-solid';
export default (env: 'node' | 'dom') => ({ plugins: [solid({ ssr: env === 'node' })] });
`,
  'ts/tests/unit/solid.dom.test.tsx': `import { render } from '@solidjs/testing-library';
import { expect, it } from 'vitest';
it('renders a solid view that the setup cleans up', () => {
  render(() => document.createElement('p'));
  expect(document.body.querySelector('p')).not.toBeNull();
});
`,
  'ts/tests/unit/xfail.test.mts': `import { it } from 'vitest';
it.fails('fails without a reason here', () => {
  throw new Error('x');
});
`,
  'ts/tests/unit/xfail-ok.test.mts': `import { it } from 'vitest';
it.fails('fails with a spec reason', { meta: { reason: 'SPEC-7: lease lost on failover' } }, () => {
  throw new Error('x');
});
`,
  'ts/tests/unit/skip.test.mts': `import { it } from 'vitest';
it.skip('waits for a fix here', () => undefined);
it('runs one check here', () => undefined);
`,
  'ts/tests/unit/todo.test.mts': `import { it } from 'vitest';
it.todo('writes the test later');
`,
  'ts/tests/unit/runtime-skip.test.mts': `import { it } from 'vitest';
it('skips itself at run time', (ctx) => {
  ctx.skip();
});
`,
  'ts/tests/unit/hook.test.mts': `import { beforeAll, describe, it } from 'vitest';
describe('installs', () => {
  beforeAll(() => {
    throw new Error('no registry here');
  });
  it('installs every tarball', () => undefined);
});
`,
  'ts/tests/live/hosts.test.mts': `import net from 'node:net';
import { live } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
const refused = (p: string) => expect.objectContaining({ code: 'testing.network', message: expect.stringContaining('[testing.live] ' + p) });
function reach(host: string): void {
  const socket = net.connect({ host, port: 443, lookup: (_h, _o, cb) => cb(new Error('no dns in tests'), '', 4) });
  socket.on('error', () => undefined);
  socket.destroy();
}
live('stripe')('stripe hosts', () => {
  it('reaches the listed host and refuses another', () => {
    expect(() => reach('api.stripe.test')).not.toThrow();
    expect(() => reach('evil.test')).toThrow(refused('stripe'));
  });
});
`,
  'ts/tests/live/fixture-hosts.test.mts': `import net from 'node:net';
import { live } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
function reach(host: string): void {
  const socket = net.connect({ host, port: 443, lookup: (_h, _o, cb) => cb(new Error('no dns in tests'), '', 4) });
  socket.on('error', () => undefined);
  socket.destroy();
}
live('example')('example hosts', () => {
  it('reaches a host of the recorded files and refuses another', () => {
    expect(() => reach('api.example.com')).not.toThrow();
    expect(() => reach('evil.test')).toThrow(expect.objectContaining({ code: 'testing.network', message: expect.stringContaining('[testing.live] example') }));
  });
});
`,
  'ts/tests/live/no-hosts.test.mts': `import net from 'node:net';
import { live } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
live('nohosts')('a provider with no hosts', () => {
  it('refuses every host that is not loopback', () => {
    expect(() => net.connect(443, 'api.nohosts.test')).toThrow(
      expect.objectContaining({ code: 'testing.network', message: expect.stringContaining('[testing.live] nohosts') }),
    );
  });
});
`,
  'ts/tests/unit/rejection.test.mts': `import { it } from 'vitest';
it('drops a rejected promise', () => {
  void Promise.reject(new Error('lost refund'));
});
`,
};

/** A test root without module.toml: its binaries come from testing.binaries, which lw test passes in LW_TEST_BINARIES. */
const ROOT_FILES: Record<string, string> = {
  'pnpm-workspace.yaml': 'packages:\n  - mod/ts\n  - tool\n',
  'tool/package.json': '{ "name": "@sandbox/tool", "type": "module" }\n',
  'tool/tests/integration/spawn.test.mts': `import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
it('runs the binaries of testing.binaries only', () => {
  expect(spawnSync('true', []).status).toBe(0);
  expect(() => spawnSync('rsync', ['--version'])).toThrow(
    expect.objectContaining({ code: 'testing.process', message: 'Test tried to start rsync, which testing.binaries of the project config does not list. Add "rsync" to testing.binaries of the project config.' }),
  );
});
`,
};

let run: SandboxRun;

beforeAll(async () => {
  run = await runSandbox(
    FILES,
    { LW_TEST_SEED: '777', LW_TEST_LIVE: 'stripe,example,nohosts', LW_TEST_DATABASE_URL: 'postgresql://lw:lw@127.0.0.1:1/lw_test', LW_TEST_BINARIES: 'true>=8' },
    ROOT_FILES,
  );
});

function file(path: string): FileResult {
  const found = run.files.get(path);
  if (!found) throw new Error(`no result for ${path}; got ${[...run.files.keys()].join(', ')}\n${run.output}`);
  return found;
}

function recordedSummary(): RunSummary {
  return JSON.parse(readFileSync(join(run.root, 'record', 'vitest-summary.json'), 'utf8')) as RunSummary;
}

/**
 * The sizing rule on the CPUs and the memory that the nested run read, with the LW_TEST_WORKERS=2 of
 * runSandbox. The nested run gets the DEVBOX_TOKENS of this worker, which a devbox always sets.
 */
function expectedWorkers(recorded: WorkerReport): WorkerReport {
  return workerCount({ cpus: recorded.cpus, memAvailable: recorded.memory, cpuMax: null, cgroupMemory: null, env: { LW_TEST_WORKERS: '2', DEVBOX_TOKENS: process.env.DEVBOX_TOKENS } });
}

describe('isolation guards in a nested run', () => {
  it('throws testing.process for a child process in a unit file', () => {
    expect(file('ts/tests/unit/spawn.test.mts').status).toBe('pass');
  });

  it('lets an integration file start node, the listed binaries and a stub from fixtures/', () => {
    expect(file('ts/tests/integration/spawn.test.mts').status).toBe('pass');
  });

  it('lets an integration file without module.toml start the binaries of testing.binaries only', () => {
    expect(file('tool/tests/integration/spawn.test.mts').status).toBe('pass');
  });

  it('lets an integration file start a stub of its temp folder and a binary of node_modules', () => {
    expect(file('ts/tests/integration/stub.test.mts').status).toBe('pass');
  });

  it('throws testing.network for a test service port in a unit file', () => {
    expect(file('ts/tests/unit/service-port.test.mts').status).toBe('pass');
  });

  it('lets an integration file reach a test service port', () => {
    expect(file('ts/tests/integration/service-port.test.mts').status).toBe('pass');
  });

  it('throws testing.fs for a write outside the worker root', () => {
    expect(file('ts/tests/unit/write.test.mts').status).toBe('pass');
    expect(existsSync(join(run.root, 'out.txt'))).toBe(false);
  });

  it('throws testing.fs for a source read from test code and lets product code read its data', () => {
    expect(file('ts/tests/unit/read.test.mts')).toMatchObject({ status: 'pass', tests: 2 });
  });

  it('lets a live test reach the hosts that module.toml lists and refuses another', () => {
    expect(file('ts/tests/live/hosts.test.mts')).toMatchObject({ status: 'pass', tier: 'live', tests: 1 });
  });

  it('falls back to the hosts of the recorded files of the provider', () => {
    expect(file('ts/tests/live/fixture-hosts.test.mts')).toMatchObject({ status: 'pass', tests: 1 });
  });

  it('refuses every host for a provider that names no host', () => {
    expect(file('ts/tests/live/no-hosts.test.mts')).toMatchObject({ status: 'pass', tests: 1 });
  });

  it('fails a test that leaves a process listener open and names its line', () => {
    expect(file('ts/tests/unit/listener.test.mts')).toMatchObject({ status: 'fail', failures: ['leaves a process listener open'] });
    expect(run.output).toMatch(/open process listener "SIGUSR2" created at \S*listener\.test\.mts:3/);
  });

  it('fails a test that leaves a DOM node in the body and names its line', () => {
    expect(file('ts/tests/unit/leak.dom.test.tsx')).toMatchObject({ status: 'fail', failures: ['leaves a node in the body'] });
    expect(run.output).toMatch(/open DOM node <div> created at \S*leak\.dom\.test\.tsx:3/);
    expect(file('ts/tests/unit/clean.dom.test.tsx').status).toBe('pass');
    expect(file('ts/tests/unit/solid.dom.test.tsx').status).toBe('pass');
  });

  it('fails it.fails without a spec reason and keeps one with a reason', () => {
    expect(file('ts/tests/unit/xfail.test.mts').status).not.toBe('pass');
    expect(run.output).toContain('"fails without a reason here" is it.fails without meta.reason');
    expect(file('ts/tests/unit/xfail-ok.test.mts').status).toBe('pass');
  });

  it('fails a skipped, a todo and a self-skipping test with testing.skip', () => {
    for (const path of ['skip', 'todo', 'runtime-skip']) expect(file(`ts/tests/unit/${path}.test.mts`).status).not.toBe('pass');
    expect(run.output).toContain('skip.test.mts skips "waits for a fix here"');
    expect(run.output).toContain('todo.test.mts skips "writes the test later"');
    expect(run.output).toContain('runtime-skip.test.mts skips "skips itself at run time"');
    expect(run.output).toContain('A test never skips');
  });

  it('fails a file whose beforeAll hook throws with the hook error, not testing.skip', () => {
    expect(file('ts/tests/unit/hook.test.mts').status).toBe('fail');
    expect(run.output).toMatch(/setup hook failed in \S*ts\/tests\/unit\/hook\.test\.mts \("installs"\): no registry here\. 1 tests did not run: "installs > installs every tarball"\./);
    expect(run.output).not.toContain('hook.test.mts skips');
  });

  it('writes the skip count and the expected failures into vitest-summary.json', () => {
    const summary = recordedSummary();
    expect(summary).toMatchObject({ seed: 777, xfails: [{ test: 'fails with a spec reason', reason: 'SPEC-7: lease lost on failover' }] });
    expect(summary).toHaveProperty('skips');
    expect(summary.workers).toEqual(expectedWorkers(summary.workers));
  });

  it('fails a test that leaves an interval open and names its line', () => {
    expect(file('ts/tests/unit/interval.test.mts')).toMatchObject({ status: 'fail', failures: ['leaves an interval open'] });
    expect(run.output).toMatch(/open interval created at \S*interval\.test\.mts:3/);
  });

  it('leaves the timer that a loop of beforeAll sets during a test to the loop', () => {
    expect(file('ts/tests/unit/owner-loop.test.mts')).toMatchObject({ status: 'pass', tests: 1 });
  });

  it('fails a test whose own promise chain leaves a timer open and names its line', () => {
    expect(file('ts/tests/unit/chain.test.mts')).toMatchObject({ status: 'fail', failures: ['leaves the timer of its own promise chain open'] });
    expect(run.output).toMatch(/open timeout created at \S*chain\.test\.mts:3/);
  });

  it('fails the run on an unhandled rejection and names the test', () => {
    expect(run.code).not.toBe(0);
    expect(run.output).toContain('lost refund');
    expect(run.output).toContain('The last test to run before this error was "drops a rejected promise"');
  });

  it('prints the seed and writes the record files', () => {
    expect(run.output).toContain('lw test: seed 777');
    expect(run.output).toContain(workerLine(expectedWorkers(recordedSummary().workers)));
    expect(file('ts/tests/integration/spawn.test.mts')).toMatchObject({ runner: 'vitest', tier: 'integration', tests: 2 });
    expect(readFileSync(join(run.root, 'record', 'vitest-junit.xml'), 'utf8')).toContain('<testsuites');
  });
});
