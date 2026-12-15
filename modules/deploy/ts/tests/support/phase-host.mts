// A FakeDockerHost that also answers a release phase (pull and up of named services) and the image prune.
import type { ExecResult } from '../../src/services/ssh.mts';
import { FakeDockerHost, FakeSshClient } from '../../src/testing/fake-ssh.mts';

const ok = (stdout = ''): ExecResult => ({ code: 0, stdout, stderr: '' });

/** The values inside single quotes of a shell line, in order. */
function quoted(command: string): string[] {
  return [...command.matchAll(/'((?:[^']|'\\'')*)'/g)].map((m) => (m[1] as string).replaceAll(`'\\''`, "'"));
}

/**
 * A node that starts the named services of a phase. A service that a phase starts shows in the
 * container list beside the app services, healthy unless `sick` holds it. `started` holds the
 * names of each `up -d --no-deps`, and `prunes` counts `docker image prune -f`.
 */
export class PhaseHost extends FakeDockerHost {
  readonly started: string[][] = [];
  readonly extras = new Set<string>();
  readonly sick = new Set<string>();
  prunes = 0;

  override exec(command: string, stdin?: string): ExecResult {
    if (command === 'docker image prune -f') {
      this.commands.push(command);
      this.prunes += 1;
      return ok('Total reclaimed space: 0B\n');
    }
    if (/ pull --quiet '/.test(command)) {
      this.commands.push(command);
      return ok();
    }
    if (command.includes(' up -d --no-deps ')) {
      this.commands.push(command);
      const names = quoted(command).slice(3);
      this.started.push(names);
      for (const name of names) this.extras.add(name);
      return ok();
    }
    const r = super.exec(command, stdin);
    if (command.startsWith('for c in $(docker ps -aq') && r.code === 0) return ok(r.stdout + [...this.extras].map((n) => `${n}|running|${this.sick.has(n) ? 'unhealthy' : 'healthy'}|img-extra-${n}\n`).join(''));
    return r;
  }
}

/** A fake SSH client whose hosts are PhaseHosts, by host name. */
export function phaseClient(hosts: string[]): FakeSshClient {
  const ssh = new FakeSshClient();
  for (const h of hosts) ssh.hosts.set(h, new PhaseHost());
  return ssh;
}

/** The PhaseHost of a host name. */
export function phaseHost(ssh: FakeSshClient, host: string): PhaseHost {
  return ssh.host(host) as PhaseHost;
}
