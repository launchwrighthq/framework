// Test helpers for fold hooks, typed for `Db`. `@launchwrighthq/db/testing` has the
// same helpers for any transaction type, for a module that cannot depend on `auth`.
import type { Db } from '@launchwrighthq/db';
import {
  type FoldCall,
  type FoldCase as BaseFoldCase,
  foldContext as baseFoldContext,
  foldTwice as baseFoldTwice,
  type RecordingFoldHook as BaseRecordingFoldHook,
  recordingFoldHook as baseRecordingFoldHook,
  type RecordingOptions as BaseRecordingOptions,
} from '@launchwrighthq/db/testing';
import type { AccountFoldHook, FoldContext } from '../services/fold-hooks.mts';

export type { FoldCall };
export type FoldCase = BaseFoldCase<Db> & { db: Db };
export type RecordingFoldHook = BaseRecordingFoldHook<Db>;
export type RecordingOptions = BaseRecordingOptions<Db>;

/** The context of one fold in `tx`. */
export function foldContext(tx: Db, c: FoldCase): FoldContext {
  return baseFoldContext(tx, c);
}

/**
 * Runs `hook.fold` once, reads the rows, runs it again and reads them again, each fold in its own
 * transaction as the merger runs it. A hook that is safe to run twice gives `once` equal to `twice`.
 */
export function foldTwice<T>(hook: AccountFoldHook, c: FoldCase & { read: () => Promise<T> }): Promise<{ once: T; twice: T }> {
  return baseFoldTwice(hook, c);
}

/** A fold hook that records each call, for the merge checks of `auth` and of the modules beside it. */
export function recordingFoldHook(module: string, order: number, opts: RecordingOptions = {}): RecordingFoldHook {
  return baseRecordingFoldHook<Db>(module, order, opts);
}
