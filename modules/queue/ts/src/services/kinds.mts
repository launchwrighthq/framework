// The job kind contracts of a project: one file `contracts/jobs/kinds/<kind>.json` per job kind
// that crosses languages, with its owner app and the JSON Schema of its payload.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APPS_CONTRACT_FILE, BootError, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { isJobKind } from '../drivers/queue/contract.mts';

/** The folder of the kind contracts, relative to the project root. */
export const KINDS_DIR = 'contracts/jobs/kinds';

/** One kind contract file. */
export interface KindContract {
  kind: string;
  /** An app of `contracts/apps.json`: the app whose worker handles the kind. */
  owner: string;
  /** The JSON Schema of the payload. */
  payload: Record<string, unknown>;
}

/** A job reference with no handler: the owner app of the kind contract runs it. */
export interface RemoteJob<P = Record<string, unknown>> {
  readonly kind: string;
  readonly remote: true;
  /** Carries the payload type only. It is never set. */
  readonly payloadType?: P;
}

/** A reference to the job kind `kind` of a kind contract. Dispatch checks the payload against its schema. */
export function remoteJob<P = Record<string, unknown>>(kind: string): RemoteJob<P> {
  if (!isJobKind(kind)) {
    throw new LaunchwrightError('queue.job.kind', `Job kind "${kind}" is invalid. Use dotted snake case with at least two parts, for example media.transcribe.`, {
      context: { kind },
    });
  }
  return { kind, remote: true };
}

/** True for a value of `remoteJob()`. */
export function isRemoteJob(value: unknown): value is RemoteJob<unknown> {
  return typeof value === 'object' && value !== null && (value as { remote?: unknown }).remote === true;
}

const contractFile = z.object({
  kind: z.string().min(1),
  owner: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
});

interface LoadedKind extends KindContract {
  schema: z.ZodType;
}

function readJson(file: string, code: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (cause) {
    throw new LaunchwrightError(code, `Cannot read ${file} as JSON.`, { cause, context: { file } });
  }
}

function loadKind(dir: string, name: string): LoadedKind {
  const file = join(dir, name);
  const parsed = contractFile.safeParse(readJson(file, 'queue.kind.invalid'));
  if (!parsed.success) {
    throw new LaunchwrightError('queue.kind.invalid', `${file} is not a kind contract: it needs kind, owner and payload. ${parsed.error.message}`, {
      cause: parsed.error,
      context: { file },
    });
  }
  const { kind, owner, payload } = parsed.data;
  if (`${kind}.json` !== name) {
    throw new LaunchwrightError('queue.kind.invalid', `${file} holds kind "${kind}". Name the file ${kind}.json.`, { context: { file, kind } });
  }
  let schema: z.ZodType;
  try {
    schema = z.fromJSONSchema(payload as Parameters<typeof z.fromJSONSchema>[0]);
  } catch (cause) {
    throw new LaunchwrightError('queue.kind.invalid', `The payload schema of ${file} is not a JSON Schema that the queue can check.`, { cause, context: { file, kind } });
  }
  return { kind, owner, payload, schema };
}

/** An app that may own a kind. `runtime` is absent when the source of the app names none. */
export interface ContractApp {
  name: string;
  runtime?: string;
}

/** The queue drivers whose jobs a Python worker reads. The `fake` driver keeps its jobs in the memory of one process. */
const PYTHON_QUEUE_DRIVERS: readonly string[] = ['postgres', 'rabbitmq', 'bullmq'];

/** The apps of `contracts/apps.json` under `root` with their runtime, or undefined when the file is absent. */
export function contractApps(root: string): ContractApp[] | undefined {
  const file = join(root, APPS_CONTRACT_FILE);
  if (!existsSync(file)) return undefined;
  const apps = (readJson(file, 'kernel.apps.invalid') as { apps?: unknown }).apps;
  if (typeof apps !== 'object' || apps === null || Array.isArray(apps)) {
    throw new LaunchwrightError('kernel.apps.invalid', `${file} has no apps object.`, { context: { file } });
  }
  return Object.entries(apps as Record<string, unknown>).map(([name, app]) => {
    const runtime = typeof app === 'object' && app !== null ? (app as { runtime?: unknown }).runtime : undefined;
    return typeof runtime === 'string' ? { name, runtime } : { name };
  });
}

/** The kind contracts of one project. `load` gives undefined when the project has no kinds folder. */
export class KindContracts {
  private constructor(private readonly kinds: Map<string, LoadedKind>) {}

  /** Reads every `<root>/contracts/jobs/kinds/*.json`. Throws `queue.kind.invalid` for a bad file. */
  static load(root: string): KindContracts | undefined {
    const dir = join(root, KINDS_DIR);
    if (!existsSync(dir)) return undefined;
    const kinds = new Map<string, LoadedKind>();
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      const loaded = loadKind(dir, name);
      kinds.set(loaded.kind, loaded);
    }
    return new KindContracts(kinds);
  }

  /** The contract of `kind`, or undefined. */
  get(kind: string): KindContract | undefined {
    const found = this.kinds.get(kind);
    return found === undefined ? undefined : { kind: found.kind, owner: found.owner, payload: found.payload };
  }

  /**
   * Checks a dispatch of `kind` and returns the parsed payload. Throws `queue.kind.unknown` with no
   * contract file, `queue.kind.owner.missing` when `apps` has no owner app, and
   * `queue.payload.invalid` for a payload that fails the schema.
   */
  checkDispatch(kind: string, payload: unknown, apps: readonly string[]): unknown {
    const found = this.kinds.get(kind);
    if (found === undefined) {
      throw new LaunchwrightError('queue.kind.unknown', `Job kind "${kind}" has no contract file ${KINDS_DIR}/${kind}.json. Add the file, or correct the kind.`, {
        context: { kind, known: [...this.kinds.keys()] },
      });
    }
    if (!apps.includes(found.owner)) {
      throw new LaunchwrightError('queue.kind.owner.missing', `Job kind "${kind}" names owner app "${found.owner}", which ${APPS_CONTRACT_FILE} does not hold. Apps: ${apps.join(', ')}.`, {
        context: { kind, owner: found.owner, apps: [...apps] },
      });
    }
    const parsed = found.schema.safeParse(payload);
    if (!parsed.success) {
      throw new LaunchwrightError('queue.payload.invalid', `The payload of job "${kind}" fails the schema of ${KINDS_DIR}/${kind}.json: ${parsed.error.message}`, {
        cause: parsed.error,
        context: { kind },
      });
    }
    return parsed.data;
  }

  /**
   * Checks that a Python owner app of `kind` has a worker on queue driver `driver`. Throws
   * `queue.kind.driver` when the owner has runtime `python` and `driver` is not one of
   * `PYTHON_QUEUE_DRIVERS`. A kind with no contract, or an owner with no known runtime, passes.
   */
  checkDriver(kind: string, driver: string, apps: readonly ContractApp[]): void {
    const found = this.kinds.get(kind);
    if (found === undefined) return;
    const owner = apps.find((a) => a.name === found.owner);
    if (owner?.runtime !== 'python' || PYTHON_QUEUE_DRIVERS.includes(driver)) return;
    throw new LaunchwrightError('queue.kind.driver', `job kind ${kind} belongs to app ${owner.name} (python), and queue driver ${driver} has no Python worker. Use postgres, rabbitmq or bullmq.`, {
      context: { kind, owner: owner.name, runtime: owner.runtime, driver, drivers: [...PYTHON_QUEUE_DRIVERS] },
    });
  }

  /**
   * Checks the handlers of a worker of app `app`. Throws BootError `queue.kind.unhandled` for a
   * kind that the app owns and does not handle, and `queue.kind.owner` for a handler of a kind
   * that another app owns.
   */
  checkWorker(app: string, handled: Iterable<string>): void {
    const kinds = new Set(handled);
    for (const kind of kinds) {
      const found = this.kinds.get(kind);
      if (found === undefined || found.owner === app) continue;
      throw new BootError('queue.kind.owner', `Boot failed in module "queue": app "${app}" has a handler for job kind "${kind}", which app "${found.owner}" owns. Remove the handler, or change owner in ${KINDS_DIR}/${kind}.json.`, {
        context: { module: 'queue', app, kind, owner: found.owner },
      });
    }
    for (const found of this.kinds.values()) {
      if (found.owner !== app || kinds.has(found.kind)) continue;
      throw new BootError('queue.kind.unhandled', `Boot failed in module "queue": app "${app}" owns job kind "${found.kind}" and its worker has no handler for it. Add the handler.`, {
        context: { module: 'queue', app, kind: found.kind },
      });
    }
  }
}
