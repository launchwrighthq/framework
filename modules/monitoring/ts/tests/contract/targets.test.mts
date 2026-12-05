import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, expect } from 'vitest';
import { type FakeDockerHost, FakeSshClient } from '@launchwrighthq/deploy/testing';
import { type CommandRunner, ComposeSshStackTarget, FakeStackTarget, LocalStackTarget, MANIFEST, type StackTarget } from '../../src/index.mts';
import { type Placed, targetContract } from '../../src/testing/index.mts';

runContract(
  targetContract({ placed: (d) => ({ files: (d as FakeStackTarget).files, env: (d as FakeStackTarget).env }) }),
  () => new FakeStackTarget(),
);
runContract(
  targetContract({ placed: (d) => ({ files: (d as FakeStackTarget).files, env: (d as FakeStackTarget).env }) }),
  () => new FakeStackTarget({ start: false }),
);

/** The local target in a fresh folder outside any git work tree, with a compose runner that only records. */
const roots: string[] = [];
const dirs = new WeakMap<StackTarget, string>();
const okRunner: CommandRunner = async () => ({ code: 0, stdout: '', stderr: '' });

function walk(dir: string, root: string, out: Record<string, string>): void {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, root, out);
    else if (e.name !== '.env' && e.name !== MANIFEST) out[relative(root, p)] = readFileSync(p, 'utf8');
  }
}

function placed(d: StackTarget): Placed {
  const dir = dirs.get(d) as string;
  const files: Record<string, string> = {};
  walk(dir, dir, files);
  const env: Record<string, string> = {};
  let text = '';
  try {
    text = readFileSync(join(dir, '.env'), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  for (const line of text.split('\n').filter((l) => l !== '')) {
    const eq = line.indexOf('=');
    env[line.slice(0, eq)] = line.slice(eq + 2, -1);
  }
  if (text !== '') expect(statSync(join(dir, '.env')).mode & 0o777).toBe(0o600);
  return { files, env };
}

function makeLocal(start: boolean): StackTarget {
  const root = mkdtempSync(join(tmpdir(), 'lw-monitoring-'));
  roots.push(root);
  const dir = join(root, 'stack');
  const d = new LocalStackTarget({ dir, start }, { run: okRunner });
  dirs.set(d, dir);
  return d;
}

runContract(targetContract({ placed }), () => makeLocal(true));
runContract(targetContract({ placed }), () => makeLocal(false));

afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** The compose-ssh target over the deploy module's fake SSH client: the files live in a FakeDockerHost. */
const hosts = new WeakMap<StackTarget, FakeDockerHost>();

function placedRemote(d: StackTarget): Placed {
  const host = hosts.get(d) as FakeDockerHost;
  const prefix = '/opt/monitoring/';
  const files: Record<string, string> = {};
  const env: Record<string, string> = {};
  for (const [path, content] of host.files) {
    if (!path.startsWith(prefix)) continue;
    const rel = path.slice(prefix.length);
    if (rel === MANIFEST) continue;
    if (rel !== '.env') {
      files[rel] = content;
      continue;
    }
    for (const line of content.split('\n').filter((l) => l !== '')) {
      const eq = line.indexOf('=');
      env[line.slice(0, eq)] = line.slice(eq + 2, -1);
    }
  }
  return { files, env };
}

function makeRemote(start: boolean): StackTarget {
  const ssh = new FakeSshClient(['ops-1.example.ts.net']);
  const d = new ComposeSshStackTarget({ host: 'ops-1.example.ts.net', start }, { ssh });
  hosts.set(d, ssh.host('ops-1.example.ts.net'));
  return d;
}

runContract(targetContract({ placed: placedRemote }), () => makeRemote(true));
runContract(targetContract({ placed: placedRemote }), () => makeRemote(false));
