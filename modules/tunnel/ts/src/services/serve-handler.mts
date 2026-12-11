import { connect } from 'node:net';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';

/** The part of `tailscale serve status --json` that the driver reads. A daemon with no handler prints `{}`. */
const serveStatus = z.looseObject({
  Web: z
    .record(z.string(), z.looseObject({ Handlers: z.record(z.string(), z.looseObject({ Proxy: z.string().optional() })).nullish() }))
    .nullish(),
});

/** The time that one connect to a handler target gets: the default of driver key `handlerConnectMs`. A loopback port answers or refuses at once. */
export const CONNECT_MS = 1000;

/** The local server that a Serve handler sends its requests to. */
export interface HandlerTarget {
  host: string;
  port: number;
}

function targetOf(proxy: string): HandlerTarget | undefined {
  if (!URL.canParse(proxy)) return undefined;
  const url = new URL(proxy);
  const port = url.port === '' ? (url.protocol === 'http:' ? 80 : 443) : Number(url.port);
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port };
}

/**
 * The proxy target of the handler on `httpsPort`, from the output of `tailscale serve status --json`.
 * Undefined when the port has no proxy handler. Throws `tunnel.tailscale.status` when the output is not the expected JSON.
 */
export function handlerTarget(out: string, httpsPort: number, driver: string): HandlerTarget | undefined {
  let raw: unknown;
  try {
    raw = out.trim() === '' ? {} : JSON.parse(out);
  } catch (err) {
    throw new LaunchwrightError('tunnel.tailscale.status', 'tailscale serve status --json did not print JSON.', { cause: err, context: { driver } });
  }
  const parsed = serveStatus.safeParse(raw);
  if (!parsed.success) {
    throw new LaunchwrightError('tunnel.tailscale.status', 'tailscale serve status --json has no handler list.', { cause: parsed.error, context: { driver } });
  }
  for (const [name, web] of Object.entries(parsed.data.Web ?? {})) {
    if (!name.endsWith(`:${httpsPort}`)) continue;
    for (const handler of Object.values(web.Handlers ?? {})) {
      const target = handler.Proxy === undefined ? undefined : targetOf(handler.Proxy);
      if (target !== undefined) return target;
    }
  }
  return undefined;
}

/** `serve` runs the serve command. `clear` turns the old handler off first. `busy` refuses the port. */
export type HandlerAction = 'serve' | 'clear' | 'busy';

/**
 * What the driver does with the handler that an HTTPS port already has. No handler, or one that
 * points at `port`, is served again. A handler of another port is cleared when nothing listens
 * there, because its run died. With a listener, another run holds the address.
 */
export async function handlerAction(target: HandlerTarget | undefined, port: number, listens: (target: HandlerTarget) => Promise<boolean>): Promise<HandlerAction> {
  if (target === undefined || target.port === port) return 'serve';
  return (await listens(target)) ? 'busy' : 'clear';
}

/** The `tunnel.tailscale.busy` error: a live program of another run holds the HTTPS port of the daemon. */
export function busyHandler(driver: string, daemon: string, httpsPort: number, target: HandlerTarget): LaunchwrightError {
  return new LaunchwrightError(
    'tunnel.tailscale.busy',
    `${driver}: HTTPS port ${httpsPort} of ${daemon} already serves the local port ${target.port}, and a program listens there. Stop that run, or close its tunnel.`,
    { context: { driver, daemon, httpsPort, port: target.port } },
  );
}

/** True when a program accepts a TCP connection at `target` within `timeoutMs`. */
export function portListens(target: HandlerTarget, timeoutMs = CONNECT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: target.host, port: target.port });
    const done = (open: boolean): void => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    // A refused or unreachable target has no listener, which is the answer and no failure.
    socket.once('error', () => done(false));
  });
}
