import type { Container } from './services/container.mts';
import { LaunchwrightError, messageOf } from './services/errors.mts';

export interface EventDef<T> {
  readonly name: string;
  readonly __type?: T;
}

export function defineEvent<T>(name: string): EventDef<T> {
  return Object.freeze({ name }) as EventDef<T>;
}

export type EventHandler<T> = (payload: T, c: Container) => void | Promise<void>;

/**
 * The caller's transaction of an event. The `Db` of the db module is one. Outside a transaction,
 * `afterCommit` runs `fn` at once. In a transaction, it keeps `fn` until the commit, and a
 * rollback drops it.
 */
export interface EventExecutor {
  afterCommit(fn: () => Promise<void> | void): Promise<void>;
}

/** Forwards one event out of the process. With `tx`, the event joins that transaction. */
export type EventTransport = (name: string, payload: unknown, tx?: EventExecutor) => Promise<void>;

export interface EmitOptions {
  /**
   * The transaction of the state change that the event reports. The transport gets it, so the
   * outbox writes the event row in it. The in-process handlers run after it commits, and never
   * after a rollback.
   */
  tx?: EventExecutor | undefined;
}

export interface EventBus {
  /** Adds a handler. Returns a function that removes it. */
  on<T>(e: EventDef<T>, h: EventHandler<T>): () => void;
  /**
   * Runs every in-process handler in order, in one new container scope, then
   * forwards the event to the transport when one is set. A failed handler does
   * not stop the others; emit() then throws LaunchwrightError('kernel.event.handler').
   * With `opts.tx`, the transport gets `tx` first, and the handlers run after `tx` commits. A
   * failed handler then makes the commit call throw, with `kernel.event.handler` as the cause.
   */
  emit<T>(e: EventDef<T>, payload: T, opts?: EmitOptions): Promise<void>;
  /** Sets the transport that forwards each event out of the process (the queue module's outbox). */
  setTransport(t: EventTransport): void;
}

/**
 * Runs each handler in order in one new scope of `container`. A failed handler does not stop the
 * others. Throws `kernel.event.handler` after the last one when any failed.
 */
async function runHandlers(container: Container, name: string, list: ReadonlyArray<EventHandler<unknown>>, payload: unknown): Promise<void> {
  if (list.length === 0) return;
  const errors: unknown[] = [];
  const scope = container.createScope();
  for (const h of list) {
    try {
      await h(payload, scope);
    } catch (err) {
      errors.push(err);
    }
  }
  await scope.dispose();
  if (errors.length > 0) {
    throw new LaunchwrightError('kernel.event.handler', `${errors.length} handler(s) of event "${name}" failed: ${errors.map(messageOf).join('; ')}`, {
      cause: errors.length === 1 ? errors[0] : new AggregateError(errors),
      context: { event: name },
    });
  }
}

export function createEventBus(container: Container): EventBus {
  const handlers = new Map<string, Array<EventHandler<unknown>>>();
  let transport: EventTransport | undefined;

  return {
    on<T>(e: EventDef<T>, h: EventHandler<T>): () => void {
      const list = handlers.get(e.name) ?? [];
      list.push(h as EventHandler<unknown>);
      handlers.set(e.name, list);
      return () => {
        const current = handlers.get(e.name) ?? [];
        handlers.set(
          e.name,
          current.filter((x) => x !== h),
        );
      };
    },

    async emit<T>(e: EventDef<T>, payload: T, opts: EmitOptions = {}): Promise<void> {
      const list = [...(handlers.get(e.name) ?? [])];
      const { tx } = opts;
      if (tx) {
        if (transport) await transport(e.name, payload, tx);
        if (list.length > 0) await tx.afterCommit(() => runHandlers(container, e.name, list, payload));
        return;
      }
      const failed = await runHandlers(container, e.name, list, payload).then(
        () => undefined,
        (err: unknown) => err,
      );
      if (transport) await transport(e.name, payload);
      if (failed !== undefined) throw failed;
    },

    setTransport(t: EventTransport): void {
      transport = t;
    },
  };
}
