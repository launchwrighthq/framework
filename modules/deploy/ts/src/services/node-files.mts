// Files on a node over SSH: an atomic write with the content on stdin, an existence test and a digest.
import { dirname } from 'node:path/posix';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import type { NodeFile } from '../drivers/target/contract.mts';
import { lastLines, shq, type SshClient, type SshHost, type SshSession } from './ssh.mts';

const MODE = /^0?[0-7]{3}$/;
const OWNER = /^[a-z_][a-z0-9_-]*(:[a-z_][a-z0-9_-]*)?$/;

/** The default mode of a node file: owner read and write only. */
export const NODE_FILE_MODE = '0600';

/** The sha256 of a text as `sha256:<hex>`, the form of `fileDigest`. */
export function contentDigest(content: string): string {
  return `sha256:${sha256(content)}`;
}

function sudoOf(on: boolean | undefined): string {
  return on ? 'sudo -n ' : '';
}

/** What is wrong with a node file, or null. */
function fileProblem(file: NodeFile): string | null {
  if (!file.path.startsWith('/') || file.path.endsWith('/')) return 'the path must be an absolute file path';
  if (file.mode !== undefined && !MODE.test(file.mode)) return `mode ${file.mode} is not an octal mode such as 0644`;
  if (file.owner !== undefined && !OWNER.test(file.owner)) return `owner ${file.owner} is not user or user:group`;
  return null;
}

/** Throws `deploy.node.file` for a path that is not absolute, a bad mode or a bad owner. */
function checkFile(node: string, file: NodeFile): void {
  const problem = fileProblem(file);
  if (problem !== null) throw new LaunchwrightError('deploy.node.file', `${node}: cannot write ${file.path}: ${problem}`, { context: { node, path: file.path } });
}

/**
 * Writes a file on a node. The content goes over the stdin of the SSH channel to `<path>.new`
 * (made with umask 077), which gets its mode and owner, then moves onto `path` in one rename. The
 * parent folder is made when absent. With `owner`, every command runs with `sudo -n`. Throws
 * `deploy.ssh.write` that names the path only.
 */
export async function writeNodeFile(session: SshSession, node: string, file: NodeFile): Promise<void> {
  checkFile(node, file);
  const sudo = sudoOf(file.owner !== undefined);
  const tmp = `${file.path}.new`;
  const steps = [
    `${sudo}mkdir -p ${shq(dirname(file.path))}`,
    `umask 077`,
    `${sudo}tee ${shq(tmp)} > /dev/null`,
    `${sudo}chmod ${file.mode ?? NODE_FILE_MODE} ${shq(tmp)}`,
    ...(file.owner !== undefined ? [`${sudo}chown ${shq(file.owner)} ${shq(tmp)}`] : []),
    `${sudo}mv -f ${shq(tmp)} ${shq(file.path)}`,
  ];
  const r = await session.exec(steps.join(' && '), { stdin: file.content });
  if (r.code !== 0) {
    throw new LaunchwrightError('deploy.ssh.write', `${node}: cannot write ${file.path} (exit ${r.code}): ${lastLines(r.stderr)}`, { context: { node, path: file.path, code: r.code } });
  }
}

/** True when `path` exists on the node. Throws `deploy.ssh.command` when the test itself fails. */
export async function pathExists(session: SshSession, node: string, path: string, opts: { sudo?: boolean } = {}): Promise<boolean> {
  const r = await session.exec(`${sudoOf(opts.sudo)}test -e ${shq(path)}`);
  if (r.code === 0) return true;
  if (r.code === 1) return false;
  throw new LaunchwrightError('deploy.ssh.command', `${node}: test of ${path} failed (exit ${r.code}): ${lastLines(r.stderr)}`, { context: { node, what: 'test -e', code: r.code } });
}

/** The `sha256:<hex>` of a node file, or null when it is absent. Throws `deploy.ssh.command` when the read fails. */
export async function fileDigest(session: SshSession, node: string, path: string, opts: { sudo?: boolean } = {}): Promise<string | null> {
  if (!(await pathExists(session, node, path, opts))) return null;
  const r = await session.exec(`${sudoOf(opts.sudo)}sha256sum ${shq(path)}`);
  const hex = /^([a-f0-9]{64})\s/.exec(r.stdout)?.[1];
  if (r.code !== 0 || hex === undefined) {
    throw new LaunchwrightError('deploy.ssh.command', `${node}: sha256sum of ${path} failed (exit ${r.code}): ${lastLines(r.stderr)}`, { context: { node, what: 'sha256sum', code: r.code } });
  }
  return `sha256:${hex}`;
}

/**
 * Opens one session to node `node` of `hosts`, runs `fn` and closes the session. Throws
 * `deploy.target.node` when `hosts` has no node of that name.
 */
export async function withNodeSession<T>(ssh: SshClient, hosts: readonly SshHost[], target: string, node: string, fn: (session: SshSession) => Promise<T>): Promise<T> {
  const host = hosts.find((h) => h.name === node);
  if (host === undefined) throw new LaunchwrightError('deploy.target.node', `${target}: no node ${node}`, { context: { target, node } });
  const session = await ssh.connect(host);
  try {
    return await fn(session);
  } finally {
    await session.close();
  }
}
