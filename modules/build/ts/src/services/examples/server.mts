// The app server of `lw example record`: the shell command of the entry, with env `PORT` on a free
// loopback port, in a process group of its own so a stop reaches the server that the shell starts.
import { type ChildProcess, spawn } from 'node:child_process';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';

/** A running app server. */
export interface ExampleServer {
  /** The origin, such as `http://127.0.0.1:41234`. */
  url: string;
  stop(): Promise<void>;
}

export interface StartServerOptions {
  command: string;
  /** The folder the command runs in: the project root. */
  cwd: string;
  /** The path that answers below 500 when the server is ready. */
  readyPath: string;
  /** The env of the command, without `PORT`. */
  env: Record<string, string | undefined>;
  /** The time the server has to answer, in ms. Default 120 s. */
  readyMs?: number;
  clock?: Clock;
}

/** The tail of the output that an error shows, in characters. */
const OUTPUT_TAIL = 4000;

/** A loopback port that no process listens on now. */
export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close(() => done(port));
    });
  });
}

/** One HTTP status of `url`, or null when nothing listens yet. */
function status(url: string): Promise<number | null> {
  return new Promise((done) => {
    const req = request(url, { agent: false }, (res) => {
      res.resume();
      done(res.statusCode ?? null);
    });
    req.on('error', () => done(null));
    req.end();
  });
}

interface Started {
  child: ChildProcess;
  output: () => string;
  exited: () => number | null | undefined;
  exit: Promise<void>;
  /** Resolves when the shell has exited and its output streams have closed. */
  closed: Promise<void>;
}

function launch(opts: StartServerOptions, port: number): Started {
  let text = '';
  let code: number | null | undefined;
  const child = spawn(opts.command, { shell: true, cwd: opts.cwd, env: { ...opts.env, PORT: String(port) }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const keep = (d: Buffer): void => {
    text = (text + d.toString()).slice(-OUTPUT_TAIL);
  };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  const exit = new Promise<void>((done) => child.once('exit', (c) => done(void (code = c))));
  const closed = new Promise<void>((done) => child.once('close', () => done()));
  return { child, output: () => text, exited: () => code, exit, closed };
}

async function waitReady(url: string, started: Started, opts: StartServerOptions, clock: Clock): Promise<void> {
  const readyMs = opts.readyMs ?? 120_000;
  const until = clock.now() + readyMs;
  for (;;) {
    const code = started.exited();
    if (code !== undefined) {
      // A process that the shell started can hold the output open, so the wait for the last lines is short.
      // The race handles the AbortError of the cut sleep.
      const timer = new AbortController();
      await Promise.race([started.closed, clock.sleep(1000, timer.signal)]);
      timer.abort();
      throw new LaunchwrightError('build.example.server', `The example server "${opts.command}" exited with code ${code} before it answered.\n${started.output()}`, { context: { command: opts.command } });
    }
    const answer = await status(url);
    if (answer !== null && answer < 500) return;
    if (clock.now() > until) {
      throw new LaunchwrightError('build.example.server', `The example server "${opts.command}" did not answer ${url} in ${readyMs / 1000} s.\n${started.output()}`, { context: { command: opts.command, url } });
    }
    await clock.sleep(100);
  }
}

/** Stops the process group: SIGTERM, then SIGKILL after 10 s. Resolves when the shell has exited. */
async function stopGroup(started: Started, clock: Clock): Promise<void> {
  const pid = started.child.pid;
  if (pid === undefined) return;
  const send = (signal: NodeJS.Signals | 0): boolean => {
    try {
      process.kill(-pid, signal);
      return true;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ESRCH') return false;
      throw new LaunchwrightError('build.example.server', `Cannot stop the example server (pid ${pid}).`, { cause, context: { pid } });
    }
  };
  const ended = async (ms: number): Promise<boolean> => {
    const until = clock.now() + ms;
    while (send(0)) {
      if (clock.now() > until) return false;
      await clock.sleep(25);
    }
    return true;
  };
  if (send('SIGTERM') && !(await ended(10_000))) {
    send('SIGKILL');
    await ended(10_000);
  }
  await started.exit;
}

/** Starts the server on a free port and waits until `readyPath` answers below 500. Throws `build.example.server`. */
export async function startExampleServer(opts: StartServerOptions): Promise<ExampleServer> {
  const clock = opts.clock ?? systemClock;
  const port = await freePort();
  const started = launch(opts, port);
  const url = `http://127.0.0.1:${port}`;
  try {
    await waitReady(`${url}${opts.readyPath}`, started, opts, clock);
  } catch (cause) {
    await stopGroup(started, clock);
    throw cause;
  }
  return { url, stop: () => stopGroup(started, clock) };
}
