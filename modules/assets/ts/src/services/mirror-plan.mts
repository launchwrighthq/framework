// The decision of a mirror set for one object key: what changed on which side since the last sync,
// and what push and pull do about it. No I/O here.
import type { ObjectInfo } from '@launchwrighthq/storage';
import type { Digest } from './hash.mts';
import type { SyncRecord } from './state.mts';

/**
 * What a store says about one object. `version` is the ETag, else the `sha256` metadata. A store
 * that lists the SHA-256 as its etag (`bunny`) gives the `sha256` from the etag.
 */
export interface RemoteFacts {
  key: string;
  size: number;
  version: string;
  sha256?: string;
  md5?: string;
}

export type MirrorStatus = 'only-local' | 'only-store' | 'same' | 'local-changed' | 'store-changed' | 'conflict';
export type MirrorAction = 'upload' | 'download' | 'conflict' | 'keep' | 'none';
export type MirrorCommand = 'push' | 'pull';

const SHA256 = /^[0-9a-f]{64}$/;
/** An ETag that is the MD5 of the bytes. A multipart ETag has a `-<parts>` suffix and is no MD5. */
const PLAIN_ETAG = /^[0-9a-f]{32}$/;

/** The facts of a listed or headed object of `store`. */
export function remoteFacts(info: ObjectInfo, store: { listsSha256: boolean }): RemoteFacts {
  const sha = store.listsSha256 ? info.etag?.toLowerCase() : info.metadata?.sha256;
  const sha256 = sha !== undefined && SHA256.test(sha) ? sha : undefined;
  const etag = info.etag?.toLowerCase();
  const md5 = etag !== undefined && PLAIN_ETAG.test(etag) ? etag : undefined;
  const version = info.etag ?? sha256 ?? `${info.size}@${info.lastModified?.toISOString() ?? 'unknown'}`;
  return { key: info.key, size: info.size, version, ...(sha256 !== undefined ? { sha256 } : {}), ...(md5 !== undefined ? { md5 } : {}) };
}

/** True or false when the facts show whether both sides hold the same bytes, else undefined. */
export function sameBytes(local: Digest, remote: RemoteFacts, record: SyncRecord | undefined): boolean | undefined {
  if (remote.sha256 !== undefined) return remote.sha256 === local.sha256;
  if (remote.md5 !== undefined) return remote.md5 === local.md5;
  if (record !== undefined && record.version === remote.version) return record.sha256 === local.sha256;
  return undefined;
}

/** True when only a `head` of the object can tell whether the bytes match. */
export function needsHead(local: Digest | undefined, remote: RemoteFacts | undefined, record: SyncRecord | undefined): boolean {
  return local !== undefined && remote !== undefined && record === undefined && sameBytes(local, remote, record) === undefined;
}

/** The status of one key. One side at least holds it. */
export function classify(local: Digest | undefined, remote: RemoteFacts | undefined, record: SyncRecord | undefined): MirrorStatus {
  if (remote === undefined) return 'only-local';
  if (local === undefined) return 'only-store';
  const same = sameBytes(local, remote, record);
  if (same === true) return 'same';
  if (record === undefined) return 'conflict';
  const localChanged = local.sha256 !== record.sha256;
  // A copy or an upgrade of the store can give the same bytes a new version. The listed SHA-256 then decides.
  const storeChanged = remote.version !== record.version && remote.sha256 !== record.sha256;
  if (localChanged && !storeChanged) return 'local-changed';
  if (!localChanged && storeChanged) return 'store-changed';
  return localChanged || same === false ? 'conflict' : 'same';
}

const ACTIONS: Record<MirrorCommand, Record<MirrorStatus, MirrorAction>> = {
  push: { 'only-local': 'upload', 'only-store': 'keep', same: 'none', 'local-changed': 'upload', 'store-changed': 'conflict', conflict: 'conflict' },
  pull: { 'only-local': 'none', 'only-store': 'download', same: 'none', 'local-changed': 'conflict', 'store-changed': 'download', conflict: 'conflict' },
};

/** What `command` does with a key of `status`. `force` turns a conflict into its transfer, which overwrites. */
export function actionOf(command: MirrorCommand, status: MirrorStatus, opts: { force: boolean }): { action: MirrorAction; overwrite: boolean } {
  const action = ACTIONS[command][status];
  if (action !== 'conflict' || !opts.force) return { action, overwrite: false };
  return { action: command === 'push' ? 'upload' : 'download', overwrite: true };
}
