// The shape of a route of the Lab server: a method, a path pattern and a handler that gives a
// reply. The handlers get the services through `LabContext`, so a test passes fakes.
import { LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import type { LabConfig } from '../config.mts';
import type { ExperimentSummary } from '../services/experiments.mts';
import type { KitApp } from '../services/kit-protocol.mts';
import type { RunSummary } from '../services/runs.mts';
import type { PickOptions } from '../services/status.mts';
import type { LabDeviceEntry } from '../ui/services/devices.mts';

/** The services that the routes call. `startLabServer` binds the module's own. */
export interface LabServices {
  listExperiments(root: string): Promise<ExperimentSummary[]>;
  readExperiment(root: string, slug: string): Promise<ExperimentSummary>;
  pick(root: string, slug: string, variants: string[], opts: PickOptions): Promise<unknown>;
  drop(root: string, slug: string, reason: string): Promise<unknown>;
  listRuns(root: string, slug: string): Promise<RunSummary[]>;
  readRun(root: string, slug: string, id: string): Promise<unknown>;
  /** Takes the shots of a `ui` experiment before a pick. */
  takeShots(slug: string): Promise<void>;
}

export interface LabContext {
  root: string;
  config: LabConfig;
  token: string;
  services: LabServices;
  devices: LabDeviceEntry[];
  locales: string[];
  /** The apps of `lab.client` and `lab.apps` that exist, with their kit. Starts their frame servers. */
  kitApps(): Promise<KitApp[]>;
}

export interface LabRequest {
  method: string;
  /** The decoded path segments after `/lab/`. */
  segments: string[];
  query: URLSearchParams;
  /** The parsed JSON body. A body that is not JSON throws with status 400. */
  body(): Promise<unknown>;
}

export interface LabReply {
  status: number;
  type: string;
  body: Buffer | string;
}

export interface Route {
  method: 'GET' | 'POST';
  /**
   * One entry per path segment after `/lab/`. A `:name` entry matches any segment and is passed on.
   * A last `*` entry matches one or more segments and passes them on as `rest`.
   */
  path: string[];
  handle(ctx: LabContext, req: LabRequest, params: Record<string, string>): Promise<LabReply>;
}

export function json(value: unknown, status = 200): LabReply {
  return { status, type: 'application/json; charset=utf-8', body: `${JSON.stringify(value)}\n` };
}

/** A refusal with an HTTP status in its context. */
export function httpError(status: number, code: string, message: string): LaunchwrightError {
  return new LaunchwrightError(code, message, { context: { status } });
}

/** The body of a request checked by `schema`, or a 400 refusal that names the issues. */
export async function bodyOf<T>(req: LabRequest, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await req.body());
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
  throw httpError(400, 'lab.request.body', `The request body is not valid: ${issues}.`);
}

/** The params of `route` when it matches the request, else undefined. */
export function matchRoute(route: Route, method: string, segments: readonly string[]): Record<string, string> | undefined {
  const rest = route.path.at(-1) === '*';
  const fixed = rest ? route.path.length - 1 : route.path.length;
  if (route.method !== method || (rest ? segments.length <= fixed : segments.length !== fixed)) return undefined;
  const params: Record<string, string> = rest ? { rest: segments.slice(fixed).join('/') } : {};
  for (const [i, want] of route.path.slice(0, fixed).entries()) {
    const got = segments[i] as string;
    if (want.startsWith(':')) params[want.slice(1)] = got;
    else if (want !== got) return undefined;
  }
  return params;
}

/** The codes of the experiment services that refuse a request, with their status. */
const REFUSALS: Array<[prefix: string, status: number]> = [
  ['lab.experiment.missing', 404],
  ['lab.slug.', 404],
  ['lab.run.id', 404],
  ['lab.pick.', 400],
  ['lab.drop.', 400],
  ['lab.ship.', 400],
  ['lab.meta.invalid', 409],
];

/** The HTTP status of an error: its context status, a refusal code of the services, else 500. */
export function statusOf(err: unknown): number {
  if (!(err instanceof LaunchwrightError)) return 500;
  const status = err.context.status;
  if (typeof status === 'number') return status;
  return REFUSALS.find(([prefix]) => err.code.startsWith(prefix))?.[1] ?? 500;
}

/** The JSON error reply `{ error: { code, message } }` of an error. */
export function errorReply(err: unknown): LabReply {
  const code = err instanceof LaunchwrightError ? err.code : 'lab.server.error';
  const message = messageOf(err);
  return json({ error: { code, message } }, statusOf(err));
}
