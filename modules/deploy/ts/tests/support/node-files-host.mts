// A FakeDockerHost that also answers the node file commands and the sudo check of services/node-files.mts.
import { createHash } from 'node:crypto';
import type { ExecResult } from '../../src/services/ssh.mts';
import { FakeDockerHost, FakeSshClient } from '../../src/testing/fake-ssh.mts';

const ok = (stdout = ''): ExecResult => ({ code: 0, stdout, stderr: '' });

/** The values inside single quotes of a shell line, in order. */
function quoted(command: string): string[] {
  return [...command.matchAll(/'((?:[^']|'\\'')*)'/g)].map((m) => (m[1] as string).replaceAll(`'\\''`, "'"));
}

/**
 * A node that keeps each written file with its mode and owner. `noSudo` makes every `sudo -n`
 * command exit 1, as on a node where sudo asks for a password.
 */
export class NodeFilesHost extends FakeDockerHost {
  readonly modes = new Map<string, string>();
  readonly owners = new Map<string, string>();
  noSudo = false;

  override exec(command: string, stdin?: string): ExecResult {
    const q = quoted(command);
    if (this.noSudo && command.startsWith('sudo -n ')) {
      this.commands.push(command);
      return { code: 1, stdout: '', stderr: 'sudo: a password is required' };
    }
    if (command === 'sudo -n true') return this.record(command, ok());
    if (/(^|&& )(sudo -n )?tee '/.test(command) && command.includes(' mv -f ')) {
      if (stdin !== undefined) this.stdins.push(stdin);
      const path = q.at(-1) as string;
      this.files.set(path, stdin ?? '');
      this.modes.set(path, /chmod (\d+) /.exec(command)?.[1] ?? '');
      const owner = /chown '([^']*)' /.exec(command)?.[1];
      if (owner === undefined) this.owners.delete(path);
      else this.owners.set(path, owner);
      return this.record(command, ok());
    }
    if (/^(sudo -n )?test -e '/.test(command)) return this.record(command, this.files.has(q[0] as string) || this.dirs.has(q[0] as string) ? ok() : { code: 1, stdout: '', stderr: '' });
    if (/^(sudo -n )?sha256sum '/.test(command)) {
      const text = this.files.get(q[0] as string) ?? '';
      return this.record(command, ok(`${createHash('sha256').update(text).digest('hex')}  ${q[0]}\n`));
    }
    return super.exec(command, stdin);
  }

  private record(command: string, result: ExecResult): ExecResult {
    this.commands.push(command);
    return result;
  }
}

/** A fake SSH client whose hosts are NodeFilesHosts, by host name. */
export function nodeFilesClient(hosts: string[]): FakeSshClient {
  const ssh = new FakeSshClient();
  for (const h of hosts) ssh.hosts.set(h, new NodeFilesHost());
  return ssh;
}

/** The NodeFilesHost of a host name. */
export function nodeHost(ssh: FakeSshClient, host: string): NodeFilesHost {
  return ssh.host(host) as NodeFilesHost;
}
