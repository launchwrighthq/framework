// The nodes of a compose target in memory, for a test that plans a release with no machine.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { ExecResult, SshClient, SshSession } from '../services/ssh.mts';

/** What one node runs. */
export interface FakeNodeState {
  /** The services whose containers run on the node, each one healthy. */
  services: readonly string[];
  /** The image digest that each service runs, by service name. */
  digests: Readonly<Record<string, string>>;
  /** The release id in the `current` file of the node. Default `fake` when a service runs. */
  release?: string;
  /** The env digest that the node stores for its release. Without it, a plan updates the node. */
  envDigest?: string;
}

const ok = (stdout = ''): ExecResult => ({ code: 0, stdout, stderr: '' });
const fail = (stderr: string, code = 1): ExecResult => ({ code, stdout: '', stderr });

const imageId = (index: number): string => `fake-image-${index}`;

/** Answers the read commands of `ComposeNodes.status` for one node. Any other command exits 127. */
function answer(state: FakeNodeState, command: string): ExecResult {
  const release = state.release ?? (state.services.length > 0 ? 'fake' : '');
  if (command.startsWith('for c in $(docker ps -aq')) return ok(state.services.map((s, i) => `${s}|running|healthy|${imageId(i)}\n`).join(''));
  if (command.startsWith('docker image inspect ')) {
    const asked = new Set([...command.matchAll(/'(fake-image-\d+)'/g)].map((m) => m[1]));
    const rows = state.services.flatMap((s, i) => (asked.has(imageId(i)) && state.digests[s] !== undefined ? [`${imageId(i)}|fake/${s}@${state.digests[s]}\n`] : []));
    return ok(rows.join(''));
  }
  if (/^cat '[^']*\/current' /.test(command)) return ok(release === '' ? '' : `${release}\n`);
  if (/^cat '[^']*\/release\.json' /.test(command)) return state.envDigest === undefined ? fail('', 1) : ok(`${JSON.stringify({ id: release, envDigest: state.envDigest })}\n`);
  if (command.startsWith('curl ')) return fail('curl: (22) The requested URL returned error: 404', 22);
  return fail(`fake nodes: a plan and a status only read, and this command is unknown: ${command}`, 127);
}

/**
 * The SSH client that `ComposeSshTarget` takes as `opts.ssh`, with the nodes of `status` by node
 * name. `plan()` and `status()` of the target read these nodes and compare digests as on a real
 * host. The target needs no `privateKey` with it. A node that `status` does not name fails to
 * connect, and a command that changes a node exits 127.
 */
export function fakeNodes(status: Readonly<Record<string, FakeNodeState>>): SshClient {
  return {
    async connect(host): Promise<SshSession> {
      const state = status[host.name];
      if (state === undefined) {
        throw new LaunchwrightError('deploy.ssh.connect', `${host.name}: fakeNodes holds no node of this name. Nodes: ${Object.keys(status).join(', ') || 'none'}`, { context: { node: host.name } });
      }
      return { exec: async (command) => answer(state, command), close: async () => undefined };
    },
  };
}
