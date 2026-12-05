import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Tunnel, TunnelInfo, TunnelOpenOptions } from '../drivers/tunnel/contract.mts';

interface Entry {
  info: TunnelInfo;
  stop(): Promise<void>;
}

/** The open tunnels of one driver. A driver adds each tunnel here, and `status()` reads it. */
export class OpenTunnels {
  private readonly entries = new Map<number, Entry>();
  private next = 1;

  /**
   * Adds a tunnel and returns its handle. `stop` ends the tunnel; the handle calls it once.
   * `ended` resolves when the tunnel ends by itself (the tool exited); the tunnel then leaves the
   * list. The handle's `closed` resolves after `close()`, after `closeAll()`, or when `ended` resolves.
   */
  add(info: TunnelInfo, stop: () => Promise<void>, ended?: Promise<unknown>): Tunnel {
    const id = this.next++;
    let markClosed!: () => void;
    const closed = new Promise<void>((resolve) => {
      markClosed = resolve;
    });
    const stopOnce = async (): Promise<void> => {
      try {
        await stop();
      } finally {
        markClosed();
      }
    };
    this.entries.set(id, { info, stop: stopOnce });
    void ended?.then(() => {
      this.entries.delete(id);
      markClosed();
    });
    let closing: Promise<void> | undefined;
    return {
      url: info.url,
      ...(info.pid === undefined ? {} : { pid: info.pid }),
      closed,
      close: () => {
        closing ??= (async () => {
          this.entries.delete(id);
          await stopOnce();
        })();
        return closing;
      },
    };
  }

  list(): TunnelInfo[] {
    return [...this.entries.values()].map((e) => ({ ...e.info }));
  }

  /** Stops every tunnel. Throws one LaunchwrightError that names each failure. */
  async closeAll(): Promise<void> {
    const all = [...this.entries.values()];
    this.entries.clear();
    const results = await Promise.allSettled(all.map((e) => e.stop()));
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []));
    if (failed.length > 0) {
      throw new LaunchwrightError('tunnel.close', `Cannot close ${failed.length} tunnel(s).`, {
        cause: failed.length === 1 ? failed[0] : new AggregateError(failed),
      });
    }
  }
}

/** Throws `tunnel.port.invalid` unless the port is an integer from 1 to 65535. */
export function checkPort(driver: string, port: number): void {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new LaunchwrightError('tunnel.port.invalid', `${driver}: port must be an integer from 1 to 65535, not ${port}.`, {
      context: { driver, port },
    });
  }
}

/** Throws `tunnel.hostname.unsupported` when a driver without the `hostname` capability gets one. */
export function checkHostname(driver: string, opts: TunnelOpenOptions | undefined, supported: boolean): void {
  if (opts?.hostname !== undefined && !supported) {
    throw new LaunchwrightError('tunnel.hostname.unsupported', `${driver} cannot open a tunnel on a fixed hostname (${opts.hostname}).`, {
      context: { driver, hostname: opts.hostname },
    });
  }
}

/**
 * Prints one line at each open of a public tunnel: anyone with the URL reaches the local server.
 * `warn` defaults to a line on stderr. Gives back `tunnel`.
 */
export function warnPublic(driver: string, port: number, tunnel: Tunnel, warn?: (line: string) => void): Tunnel {
  const line = `${driver}: the local server on port ${port} is public at ${tunnel.url}`;
  if (warn) warn(line);
  else process.stderr.write(`${line}\n`);
  return tunnel;
}
