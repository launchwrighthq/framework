import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { CliOptions, TailnetTools } from '../../src/index.mts';

/** The node of one endpoint in `FakeTailnet`. */
export interface FakeNode {
  /** True while a daemon answers on the endpoint. */
  answers: boolean;
  state: string;
  hostname: string;
  tags: string[];
}

/**
 * The two binaries of a tailnet with no process. `cli` answers `status --json`, `up` and `logout`
 * for the node of the endpoint, and fails as the real CLI does when no daemon answers.
 */
export class FakeTailnet implements TailnetTools {
  readonly nodes = new Map<string, FakeNode>();
  /** Each `cli` call that reached a daemon: `<endpoint> <args>`. */
  readonly calls: string[] = [];
  readonly options: CliOptions[] = [];
  /** The endpoint of each daemon start, and of each stop of a started daemon. */
  readonly started: string[] = [];
  readonly stopped: string[] = [];
  /** When set, `up` fails with this message. */
  upError: string | undefined;
  /** When set, a daemon start waits for it before the daemon answers. */
  startGate: (() => Promise<void>) | undefined;

  /** Adds the node of `endpoint`. Without `answers`, its daemon is down until `daemon()` starts it. */
  node(endpoint: string, node: Partial<FakeNode> = {}): FakeNode {
    const full = { answers: false, state: 'NeedsLogin', hostname: 'node', tags: [], ...node };
    this.nodes.set(endpoint, full);
    return full;
  }

  async cli(endpoint: string | undefined, args: string[], opts: CliOptions = {}): Promise<string> {
    const node = this.nodes.get(endpoint ?? '');
    if (node === undefined || !node.answers) {
      throw new LaunchwrightError('tunnel.command.failed', `tailscale ${args.join(' ')} failed with code 1.`, { context: { stderr: ['failed to connect to local tailscaled'] } });
    }
    this.calls.push(`${endpoint} ${args.join(' ')}`);
    this.options.push(opts);
    if (args[0] === 'status') {
      const dns = node.state === 'Running' ? `${node.hostname}.tailnet.test.` : '';
      return JSON.stringify({ BackendState: node.state, Self: { DNSName: dns, TailscaleIPs: ['100.64.0.5'], Tags: node.tags } });
    }
    if (args[0] === 'up') {
      if (this.upError !== undefined) throw new LaunchwrightError('tunnel.command.failed', this.upError);
      opts.onLine?.('To authenticate, visit: https://login.example.test/a/1', 'stderr');
      const value = (flag: string): string | undefined => args.find((a) => a.startsWith(`${flag}=`))?.slice(flag.length + 1);
      Object.assign(node, { state: 'Running', hostname: value('--hostname') ?? node.hostname, tags: value('--advertise-tags')?.split(',') ?? [] });
    }
    if (args[0] === 'logout') node.state = 'NeedsLogin';
    return '';
  }

  async daemon(ref: { endpoint: string }, probe: () => Promise<'ready' | 'wait'>): ReturnType<TailnetTools['daemon']> {
    const node = this.nodes.get(ref.endpoint) ?? this.node(ref.endpoint);
    this.started.push(ref.endpoint);
    await this.startGate?.();
    node.answers = true;
    const stop = async (): Promise<void> => {
      node.answers = false;
      this.stopped.push(ref.endpoint);
    };
    try {
      if ((await probe()) !== 'ready') throw new LaunchwrightError('tunnel.timeout', 'the fake daemon was not ready');
    } catch (err) {
      await stop();
      throw err;
    }
    return { pid: 4242, exit: new Promise(() => undefined), ended: false, stop };
  }
}
