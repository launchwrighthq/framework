// The adapters of a project: a probe or an event source in one file, and a rule from code.
import { BaseDriver, type Container, LaunchwrightError, type Logger, systemClock, token, type z } from '@launchwrighthq/kernel';
import { STATUS_CAPABILITIES, STATUS_SPEC_VERSION, type StatusCapability, type StatusProbe, type StatusReading } from '../../drivers/status/contract.mts';
import { type FetchLike, globalFetch, type HttpOptions } from '../../services/http.mts';
import { type StatusRule, statusRule } from '../config.mts';
import type { StatusEvent } from './event.mts';

const ADAPTER_NAME = /^[a-z][a-z0-9-]*$/;

/** What a project probe gets besides its config. */
export interface StatusProbeContext {
  /** The fetch of the probe. Pass it to `requestJson`; a test passes a fetch that replays recorded answers. */
  fetch: FetchLike;
  now: () => Date;
}

/** A probe of a project: `apps/status/src/status/<name>.probe.mts` exports it as its default. */
export interface StatusProbeDef<C extends z.ZodType = z.ZodType> {
  readonly kind: 'status-probe';
  /** The probe name. `ops.status.drivers.<name>` holds its config; without an entry the probe runs on `{}`. */
  name: string;
  /** `auth`, and `balance` or `quota` when a reading carries them. */
  capabilities: StatusCapability[];
  /** The schema of the config. */
  config: C;
  probe(cfg: z.output<C>, ctx: StatusProbeContext): Promise<StatusReading>;
}

/** An event of a project source. `source` defaults to the name of the source. */
export type SourceEvent = Omit<StatusEvent, 'source'> & { source?: string };

/** What a project source gets at each run. */
export interface StatusSourceContext {
  container: Container;
  log: Logger;
  now: Date;
}

/** An event source of a project: `apps/status/src/status/<name>.source.mts` exports it as its default. */
export interface StatusSourceDef {
  readonly kind: 'status-source';
  name: string;
  /** A cron in UTC. The queue scheduler runs it on one replica under its leader lock. */
  schedule: string;
  run(ctx: StatusSourceContext): Promise<SourceEvent[]>;
}

function checkName(what: string, name: string): void {
  if (!ADAPTER_NAME.test(name)) {
    throw new LaunchwrightError('ops.status.adapter', `${what} name "${name}" must be lower case letters, digits and -`, { context: { name } });
  }
}

/** A probe in one file. The capabilities must hold `auth`. */
export function defineStatusProbe<C extends z.ZodType>(def: Omit<StatusProbeDef<C>, 'kind'>): StatusProbeDef<C> {
  checkName('a status probe', def.name);
  const unknown = def.capabilities.filter((c) => !(STATUS_CAPABILITIES as readonly string[]).includes(c));
  if (!def.capabilities.includes('auth') || unknown.length > 0) {
    throw new LaunchwrightError('ops.status.adapter', `status probe "${def.name}" needs the capability auth, and knows only ${STATUS_CAPABILITIES.join(', ')}`, {
      context: { name: def.name, capabilities: def.capabilities },
    });
  }
  return { kind: 'status-probe', ...def };
}

/** An event source in one file. The schedule is checked when the status app schedules it. */
export function defineStatusSource(def: Omit<StatusSourceDef, 'kind'>): StatusSourceDef {
  checkName('a status source', def.name);
  return { kind: 'status-source', ...def };
}

/** A routing rule from code, in the shape of an entry of `opsStatus.rules`. A bad rule throws. */
export function defineStatusRule(rule: z.input<typeof statusRule>): StatusRule {
  const parsed = statusRule.safeParse(rule);
  if (!parsed.success) throw new LaunchwrightError('ops.status.adapter', `a status rule is invalid: ${parsed.error.issues[0]?.message ?? 'invalid'}`, { cause: parsed.error });
  return parsed.data;
}

/** The status probe of a project probe file, over one config. */
export class ProjectStatusProbe<C extends z.ZodType = z.ZodType> extends BaseDriver implements StatusProbe {
  private readonly cfg: z.output<C>;
  private readonly ctx: StatusProbeContext;

  constructor(
    private readonly def: StatusProbeDef<C>,
    cfg: Record<string, unknown>,
    opts: HttpOptions = {},
  ) {
    super(def.name, STATUS_SPEC_VERSION, def.capabilities);
    this.cfg = def.config.parse(cfg);
    this.ctx = { fetch: opts.fetch ?? globalFetch, now: opts.now ?? (() => systemClock.date()) };
  }

  probe(): Promise<StatusReading> {
    return this.def.probe(this.cfg, this.ctx);
  }
}

/** The probe and source files that the status app loaded. */
export interface StatusAdapters {
  probes: StatusProbeDef[];
  sources: StatusSourceDef[];
}

/** The loaded adapters. The status app binds them; the probe manager and the scheduler read them. */
export const OPS_STATUS_ADAPTERS = token<StatusAdapters>('ops.status.adapters');
