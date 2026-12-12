// `lw-tailnet serve <instance> <port>`: one local dev port on a dev tailnet instance, in the foreground.
import { UsageError } from '@launchwrighthq/kernel/args';
import { checkInstanceNames } from '../services/tailnet.mts';
import { serveVerb } from '../services/tailnet-serve.mts';
import type { TailnetCommand } from './lw-tailnet.mts';

const USAGE = '<instance> <port>';
const SIGNALS = ['SIGTERM', 'SIGINT'] as const;
/** The period of the timer that keeps the process alive: the longest that Node takes, about 24.8 days. */
const HOLD_MS = 2 ** 31 - 1;

/** The stop request of one serve. `dispose` runs after the serve ends. */
export interface StopSource {
  signal: AbortSignal;
  dispose(): void;
}

/** A stop that aborts on the first SIGTERM or SIGINT of this process. A second signal gets the default action. */
export function processStop(): StopSource {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  for (const name of SIGNALS) process.once(name, abort);
  // A signal listener does not keep Node alive. With an external daemon no child process does
  // either, so this timer holds the event loop open until the serve ends.
  const hold = setInterval(() => undefined, HOLD_MS);
  return {
    signal: controller.signal,
    dispose: () => {
      clearInterval(hold);
      for (const name of SIGNALS) process.off(name, abort);
    },
  };
}

/** The port of `word`, or a `UsageError`. */
function portOf(word: string): number {
  const port = /^\d{1,5}$/.test(word) ? Number(word) : Number.NaN;
  if (!(port >= 1 && port <= 65535)) throw new UsageError(`The port "${word}" must be an integer from 1 to 65535.`, { context: { port: word } });
  return port;
}

/** The `serve` entry of the dispatch table. `stop` replaces the process signals in a test. */
export function serveCommand(stop: () => StopSource = processStop): TailnetCommand {
  return {
    usage: USAGE,
    summary: 'Serve one local port on HTTPS port 443 of a dev tailnet instance and print the URL; start its daemon when none answers; a stop turns the handler off and stops a daemon that it started',
    run: async (t, a) => {
      if (a.positionals.length !== 2) throw new UsageError(`usage: ${t.command} serve ${USAGE}`);
      const [instance, word] = a.positionals as [string, string];
      checkInstanceNames([instance]);
      const port = portOf(word);
      const source = stop();
      try {
        return await serveVerb(t, { instance, port, signal: source.signal });
      } finally {
        source.dispose();
      }
    },
  };
}
