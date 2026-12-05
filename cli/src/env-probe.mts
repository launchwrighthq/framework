// The env probe of `lw apps contract`: evaluates `launchwright.config.ts` with env markers in a
// worker thread. The worker has its own `process.env` and its own module cache, so the probe never
// changes the env of the CLI process and every project file loads again with the probe env.
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { messageOf } from '@launchwrighthq/kernel';
import { CONFIG_FORMAT_HOOK } from './loader.mts';
import { PROJECT_MARKER } from './project.mts';
import { CliError } from './registry.mts';

/** The marker that a probe gives for env key number `i`. Digits only, so a lower-casing step keeps it. */
export const envMarker = (i: number): string => `\u0000lw-env-${i}\u0000`;

/** A whole marker, and a marker inside other text. */
const MARKER = /^\u0000lw-env-(\d+)\u0000$/;
const MARKER_INSIDE = /\u0000lw-env-(\d+)\u0000/;

/** The env key of `text` when it is one whole marker (`whole`) or holds one, else undefined. */
export function markedKey(text: string, keys: readonly string[]): { key: string; whole: boolean } | undefined {
  const whole = MARKER.exec(text);
  const found = whole ?? MARKER_INSIDE.exec(text);
  return found === null ? undefined : { key: keys[Number(found[1])] ?? '?', whole: whole !== null };
}

/** The env key of each marker that `text` holds, in order. */
export const markedKeys = (text: string, keys: readonly string[]): string[] =>
  [...text.matchAll(new RegExp(MARKER_INSIDE.source, 'g'))].map((m) => keys[Number(m[1])] ?? '?');

/** A config evaluated by `probeProjectEnv`. */
export interface EnvProbe {
  /** The default export of the config, without its functions and symbols. */
  config: Record<string, unknown>;
  /** The env key of each marker number. */
  keys: string[];
  /** The keys that the config read and `declared` does not accept. Each read as unset. */
  undeclared: string[];
  /** The keys of `undeclared` that a project file read, not Node or a package alone. */
  readByProject: string[];
}

/** What the worker gets as `workerData`. */
interface ProbeInput {
  tsx: string;
  hook: string;
  url: string;
  root: string;
  rootUrl: string;
  listed: readonly string[];
  marked: readonly string[];
  answer: SharedArrayBuffer;
}

type ProbeMessage = { ask: string } | { done: Omit<EnvProbe, 'config'> & { config: unknown } } | { failed: unknown };

// The worker asks the CLI thread whether a key is declared and waits on `answer` (1 yes, 2 no), so
// a read of `process.env` in the config stays synchronous.
const PROBE_WORKER = `
import { register } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';
const { tsx, hook, url, root, rootUrl, listed, marked, answer } = workerData;
const state = new Int32Array(answer);
const answers = new Map();
const keys = [];
const undeclared = [];
const readByProject = [];
function declared(name) {
  if (!answers.has(name)) {
    Atomics.store(state, 0, 0);
    parentPort.postMessage({ ask: name });
    Atomics.wait(state, 0, 0);
    answers.set(name, Atomics.load(state, 0) === 1);
  }
  return answers.get(name);
}
function projectFrame() {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 64;
  const stack = new Error().stack ?? '';
  Error.stackTraceLimit = limit;
  return stack.split('\\n').some((line) => [root, rootUrl].some((p) => {
    const at = line.indexOf(p);
    return at >= 0 && !line.slice(at + p.length).includes('node_modules');
  }));
}
function known(name) {
  if (typeof name !== 'string') return false;
  if (declared(name)) return true;
  if (!undeclared.includes(name)) undeclared.push(name);
  if (!readByProject.includes(name) && projectFrame()) readByProject.push(name);
  return marked.includes(name);
}
const mark = (name) => '\\u0000lw-env-' + (keys.includes(name) ? keys.indexOf(name) : keys.push(name) - 1) + '\\u0000';
function plain(value, seen) {
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return seen.get(value);
  const out = Array.isArray(value) ? [] : {};
  seen.set(value, out);
  for (const [k, v] of Object.entries(value)) out[k] = plain(v, seen);
  return out;
}
try {
  (await import(tsx)).register();
  register('data:text/javascript,' + encodeURIComponent(hook));
  process.env = new Proxy({}, {
    get: (_t, name) => (known(name) ? mark(name) : undefined),
    has: (_t, name) => known(name),
    ownKeys: () => [...listed],
    getOwnPropertyDescriptor: (_t, name) => (known(name) ? { value: mark(name), enumerable: true, configurable: true, writable: true } : undefined),
  });
  const config = (await import(url)).default;
  parentPort.postMessage({ done: { config: plain(config, new Map()), keys, undeclared, readByProject } });
} catch (error) {
  parentPort.postMessage({ failed: error });
}
`;

/** The worker input for `root`, with an empty answer slot. */
function probeInput(root: string, listed: readonly string[], marked: readonly string[]): ProbeInput {
  const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href;
  const file = join(root, PROJECT_MARKER);
  return { tsx, hook: CONFIG_FORMAT_HOOK, url: pathToFileURL(file).href, root: `${root}${sep}`, rootUrl: `${pathToFileURL(root).href}/`, listed, marked, answer: new SharedArrayBuffer(4) };
}

/** Runs the probe worker. Answers each `ask` with `declared` and resolves with the last message. */
function runProbeWorker(input: ProbeInput, declared: (name: string) => boolean): Promise<ProbeMessage> {
  const state = new Int32Array(input.answer);
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(PROBE_WORKER)}`), { workerData: input });
  return new Promise<ProbeMessage>((resolve, reject) => {
    worker.on('message', (message: ProbeMessage) => {
      if (!('ask' in message)) return resolve(message);
      let answer = 2;
      try {
        answer = declared(message.ask) ? 1 : 2;
      } catch (cause) {
        reject(cause as Error);
      }
      Atomics.store(state, 0, answer);
      Atomics.notify(state, 0);
    });
    worker.on('error', reject);
    worker.on('exit', (code) => reject(new Error(`the env probe worker exited with code ${code} before it answered`)));
  }).finally(() => worker.terminate());
}

/**
 * Evaluates `<root>/launchwright.config.ts` in a worker with a probe `process.env`: a key that
 * `declared` accepts reads as `envMarker(i)`, and every other key reads as unset and goes into
 * `undeclared`. So no value of the process environment reaches the config, and a parse of an
 * undeclared key sees no marker. A key of `marked` reads as a marker although it is undeclared,
 * so a caller can find where its value goes. The keys of the probe are `listed`, so a spread of
 * `process.env` does not depend on the shell. A write to `process.env` stays in the worker.
 */
export async function probeProjectEnv(root: string, declared: (name: string) => boolean, listed: readonly string[], marked: readonly string[] = []): Promise<EnvProbe> {
  const input = probeInput(root, listed, marked);
  const file = join(root, PROJECT_MARKER);
  let result: ProbeMessage;
  try {
    result = await runProbeWorker(input, declared);
  } catch (cause) {
    throw new CliError(`cannot load ${file} with env markers: ${messageOf(cause)}`, { cause, exitCode: 1 });
  }
  if ('failed' in result) throw new CliError(`cannot load ${file} with env markers: ${messageOf(result.failed)}`, { cause: result.failed, exitCode: 1 });
  if (!('done' in result)) throw new CliError(`the env probe of ${file} gave no result`, { exitCode: 1 });
  const { config, ...rest } = result.done;
  if (typeof config !== 'object' || config === null || Array.isArray(config)) throw new CliError(`${file} must export a config object as default`, { exitCode: 1 });
  return { config: config as Record<string, unknown>, ...rest };
}
