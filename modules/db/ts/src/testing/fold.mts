// Test helpers for account fold hooks. A module that registers an
// `AccountFoldHook` tests it with `foldTwice` (the fold is safe to run twice) and with
// `recordingFoldHook` beside it. `@launchwrighthq/auth/testing` gives the same helpers typed for `Db`.
import type { AccountFoldHook, AdoptVisitorContext, FoldContext, ForgetDeviceContext, MergeOrigin } from '../services/account-fold.mts';

/** A database that runs a function in a transaction, such as the `Db` of `@launchwrighthq/db`. */
export interface FoldDb<Tx> {
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export interface FoldCase<Tx> {
  db: FoldDb<Tx>;
  tenantId: string;
  from: string;
  into: string;
  origin?: MergeOrigin;
  now?: Date;
  mergeId?: string;
}

/** The context of one fold in `tx`. */
export function foldContext<Tx>(tx: Tx, c: FoldCase<Tx>): FoldContext<Tx> {
  return {
    tx,
    tenantId: c.tenantId,
    from: c.from,
    into: c.into,
    origin: c.origin ?? 'console',
    now: c.now ?? new Date(0),
    mergeId: c.mergeId ?? '00000000-0000-7000-8000-000000000000',
  };
}

/**
 * Runs `hook.fold` once, reads the rows, runs it again and reads them again, each fold in its own
 * transaction as the merger runs it. A hook that is safe to run twice gives `once` equal to `twice`.
 */
export async function foldTwice<Tx, T>(hook: AccountFoldHook<Tx>, c: FoldCase<Tx> & { read: () => Promise<T> }): Promise<{ once: T; twice: T }> {
  await c.db.transaction((tx) => hook.fold(foldContext(tx, c)));
  const once = await c.read();
  await c.db.transaction((tx) => hook.fold(foldContext(tx, c)));
  return { once, twice: await c.read() };
}

/** One call that a `recordingFoldHook` saw. */
export type FoldCall =
  | { step: 'refuse'; from: string; into: string }
  | { step: 'rank'; userId: string }
  | { step: 'fold'; from: string; into: string; mergeId: string }
  | { step: 'adoptVisitor'; visitorId: string; userId: string }
  | { step: 'forgetDevice'; deviceId: string; userId: string };

export interface RecordingFoldHook<Tx = unknown> extends AccountFoldHook<Tx> {
  readonly calls: FoldCall[];
  /** The `fold` calls, for the check "each hook ran once". */
  folds(): number;
}

export interface RecordingOptions<Tx = unknown> {
  /** `refuse` gives this reason. Default: null. */
  refuse?: string;
  /** `rank` gives the weight of each user id. Default: null. */
  rank?: Record<string, number>;
  /** The first `fold` call throws this error, the next ones pass. */
  failOnce?: Error;
  /** Runs inside each `fold`, in the transaction of the step, for example to write a row. */
  onFold?: (ctx: FoldContext<Tx>) => Promise<void>;
  onAdopt?: (ctx: AdoptVisitorContext<Tx>) => Promise<void>;
  onForget?: (ctx: ForgetDeviceContext<Tx>) => Promise<void>;
}

/** A fold hook that records each call, for the merge checks of `auth` and of the modules beside it. */
export function recordingFoldHook<Tx = unknown>(module: string, order: number, opts: RecordingOptions<Tx> = {}): RecordingFoldHook<Tx> {
  const calls: FoldCall[] = [];
  let failure = opts.failOnce;
  return {
    module,
    order,
    calls,
    folds: () => calls.filter((c) => c.step === 'fold').length,
    async refuse(q) {
      calls.push({ step: 'refuse', from: q.from, into: q.into });
      return opts.refuse ?? null;
    },
    async rank(q) {
      calls.push({ step: 'rank', userId: q.userId });
      return opts.rank?.[q.userId] ?? null;
    },
    async fold(ctx) {
      if (failure !== undefined) {
        const err = failure;
        failure = undefined;
        throw err;
      }
      calls.push({ step: 'fold', from: ctx.from, into: ctx.into, mergeId: ctx.mergeId });
      await opts.onFold?.(ctx);
    },
    async adoptVisitor(ctx) {
      calls.push({ step: 'adoptVisitor', visitorId: ctx.visitorId, userId: ctx.userId });
      await opts.onAdopt?.(ctx);
    },
    async forgetDevice(ctx) {
      calls.push({ step: 'forgetDevice', deviceId: ctx.deviceId, userId: ctx.userId });
      await opts.onForget?.(ctx);
    },
  };
}
