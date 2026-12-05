// Event ingest: the tracked event registry and `track` on the `analytics_events` table.
import { type Db, scopedQuery, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError, systemClock, type z } from '@launchwrighthq/kernel';
import { analyticsEvents } from '../schema/index.mts';
import type { Actor, PropsSchema, TrackedEvent, TrackedRow } from './types.mts';

/** An event name: lower case words joined by `.`, `:` or `-`, 100 characters at most. */
const NAME = /^[a-z][a-z0-9_]*(?:[.:-][a-z0-9_]+)*$/;
/** A dim name: a JSON key that is safe as a jsonb path literal. */
const DIM = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const MAX_DIMS = 8;

/** Throws `analytics.event.name` for a name that is not a valid event name. */
export function checkEventName(name: string): void {
  if (typeof name !== 'string' || name.length > 100 || !NAME.test(name)) {
    throw new LaunchwrightError('analytics.event.name', `"${String(name)}" is not an event name. Use lower case words joined by ".", ":" or "-".`, {
      context: { name },
    });
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}

interface Registered {
  name: string;
  schema: PropsSchema;
  dims: readonly string[];
}

export interface TrackingOptions {
  strict: boolean;
  maxPropsBytes: number;
  now?: () => Date;
}

/** The tracked event registry and the event writer. */
export class Tracking {
  constructor(
    protected readonly db: Db,
    protected readonly opts: TrackingOptions,
    private readonly defs = new Map<string, Registered>(),
  ) {}

  /** The same registry on another `Db`, for example a transaction. */
  withDb(db: Db): Tracking {
    return new Tracking(db, this.opts, this.defs);
  }

  define<S extends PropsSchema>(name: string, schema: S, opts: { dims?: string[] } = {}): TrackedEvent<z.input<S>> {
    checkEventName(name);
    const dims = [...new Set(opts.dims ?? [])];
    if (dims.length > MAX_DIMS || dims.some((d) => !DIM.test(d))) {
      throw new LaunchwrightError('analytics.event.dims', `Event "${name}" has bad dims. Give at most ${MAX_DIMS} names of letters, digits and _.`, {
        context: { name, dims },
      });
    }
    const known = this.defs.get(name);
    if (known && (known.schema !== schema || known.dims.join() !== dims.join())) {
      throw new LaunchwrightError('analytics.event.exists', `Event "${name}" is already defined with another schema or other dims.`, {
        context: { name },
      });
    }
    if (!known) this.defs.set(name, { name, schema, dims });
    return {
      name,
      schema,
      dims,
      track: (props, actor, at) => this.track(name, props, actor, at),
    };
  }

  /** The registered events with dims, for `rollup`. */
  dimmed(): Array<{ name: string; dims: readonly string[] }> {
    return [...this.defs.values()].filter((d) => d.dims.length > 0).map(({ name, dims }) => ({ name, dims }));
  }

  async track(name: string, props: Record<string, unknown>, actor: Actor, at?: Date, opts: WriteOptions = {}): Promise<TrackedRow> {
    if (opts.tx) return withTx(this, opts.tx).track(name, props, actor, at);
    checkEventName(name);
    if (typeof actor?.userId !== 'string' || actor.userId.length === 0 || actor.userId.length > 200) {
      throw new LaunchwrightError('analytics.event.actor', `Event "${name}" needs an actor with a userId of 1 to 200 characters.`, { context: { name } });
    }
    const scope = tenantScope(actor.tenantId);
    const when = at ?? (this.opts.now ?? systemClock.date)();
    if (!(when instanceof Date) || Number.isNaN(when.getTime())) {
      throw new LaunchwrightError('analytics.event.at', `Event "${name}" has an invalid "at" date.`, { context: { name } });
    }
    const stored = this.validProps(name, props);
    const [row] = await scopedQuery(this.db, analyticsEvents, scope).insert({ name, actorId: actor.userId, props: stored, at: when });
    if (!row) throw new LaunchwrightError('analytics.event.failed', `The insert of event "${name}" returned no row.`, { context: { name } });
    return { id: row.id, name: row.name, tenantId: row.tenantId, actorId: row.actorId, props: row.props, at: row.at };
  }

  private validProps(name: string, props: Record<string, unknown>): Record<string, unknown> {
    const def = this.defs.get(name);
    if (!def && this.opts.strict) {
      throw new LaunchwrightError('analytics.event.unknown', `Event "${name}" is not defined. Call defineTrackedEvent first, or set analytics.strict to false.`, {
        context: { name },
      });
    }
    let out: unknown = props;
    if (def) {
      const parsed = def.schema.safeParse(props);
      if (!parsed.success) {
        throw new LaunchwrightError('analytics.event.invalid', `The props of event "${name}" do not match its schema: ${parsed.error.message}`, {
          cause: parsed.error,
          context: { name, issues: parsed.error.issues.map((i) => i.path.join('.')) },
        });
      }
      out = parsed.data;
    }
    if (!isPlainObject(out)) {
      throw new LaunchwrightError('analytics.event.invalid', `The props of event "${name}" must be a plain object.`, { context: { name } });
    }
    let json: string;
    try {
      json = JSON.stringify(out);
    } catch (cause) {
      throw new LaunchwrightError('analytics.event.invalid', `The props of event "${name}" are not JSON.`, { cause, context: { name } });
    }
    const bytes = Buffer.byteLength(json, 'utf8');
    if (bytes > this.opts.maxPropsBytes) {
      throw new LaunchwrightError('analytics.event.too-large', `The props of event "${name}" are ${bytes} bytes. The limit is ${this.opts.maxPropsBytes}.`, {
        context: { name, bytes, max: this.opts.maxPropsBytes },
      });
    }
    // The stored props are the JSON form, so a Date becomes a string here and not in the database.
    return JSON.parse(json) as Record<string, unknown>;
  }
}
