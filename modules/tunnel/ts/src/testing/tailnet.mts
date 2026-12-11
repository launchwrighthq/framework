// The outside effects of the dev tailnet verbs for a test: no administrator, no program run and no daemon.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import type { AdminChanges } from '../services/admin-step.mts';
import { hostsPath, replaceHostsBlock } from '../services/hosts-block.mts';
import type { TailnetTools } from '../services/instance-daemon.mts';
import { servicePaths } from '../services/service-def.mts';
import type { TailnetDeps } from '../services/tailnet.mts';
import type { TailnetHost } from '../services/tailnet-host.mts';

/** Two binaries of a machine where no daemon answers, for a test that starts no process. */
export const NO_DAEMON: TailnetTools = {
  async cli(_endpoint, args) {
    throw new LaunchwrightError('tunnel.command.failed', `tailscale ${args.join(' ')} failed with code 1.`);
  },
  async daemon() {
    throw new LaunchwrightError('tunnel.exited', 'this test starts no daemon');
  },
};

export interface FakeTailnetDeps {
  deps: TailnetDeps;
  /** The files that need the administrator, by path: the hosts file and the service files. Null means absent. */
  files: Record<string, string | null>;
  /** The changes of each administrator step that ran. */
  adminSteps: AdminChanges[];
  /** Each program call: the file, then its arguments. */
  runs: string[][];
  /** What the next administrator step and the next program call answer. */
  answers: { adminCode: number; run: (file: string, args: string[]) => Promise<{ code: number; output: string }> };
}

/**
 * The outside effects of the tailnet verbs with no administrator and no program, on the machine
 * folder `machineDir`. A passed administrator step writes its changes into `files`, so the next
 * sync sees them. The host name `bench.example.test` gives the machine name `bench`.
 */
export function fakeTailnetDeps(machineDir: string, host: Partial<TailnetHost> = {}): FakeTailnetDeps {
  const full: TailnetHost = { platform: 'linux', env: {}, home: machineDir, machineDir, hostName: 'bench.example.test', nodeBinary: process.execPath, user: 'dev', isTTY: true, ...host };
  const files: Record<string, string | null> = { [hostsPath(full.platform, full.env)]: '127.0.0.1 localhost\n' };
  for (const path of servicePaths(full.platform, machineDir)) files[path] = null;
  const adminSteps: AdminChanges[] = [];
  const runs: string[][] = [];
  const answers: FakeTailnetDeps['answers'] = { adminCode: 0, run: async () => ({ code: 0, output: '1.90.0\n' }) };
  const deps: TailnetDeps = {
    host: full,
    async admin(_file, _args, changes) {
      adminSteps.push(changes);
      if (answers.adminCode !== 0) return answers.adminCode;
      if (changes.hosts !== undefined) files[changes.hosts.path] = replaceHostsBlock(files[changes.hosts.path] ?? '', changes.hosts.block);
      for (const part of changes.parts) files[part.path] = part.text ?? null;
      return 0;
    },
    run(file, args) {
      runs.push([file, ...args]);
      return answers.run(file, args);
    },
    probe: async () => ({ held: false }),
    exists: () => true,
    readText: async (path) => (path in files ? (files[path] ?? null) : readTextOrNull(path)),
  };
  return { deps, files, adminSteps, runs, answers };
}
