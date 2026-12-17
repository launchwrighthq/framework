// The rows of a mirror set: each key that the checkout or the store holds, with its local digest,
// its store facts, its sync record and its status.
import { type Digest, fileDigest, textDigest } from './hash.mts';
import { discoverSet, LINK_SUFFIX, type LocalEntry, type Skipped } from './discover.mts';
import { classify, type MirrorStatus, needsHead, type RemoteFacts, remoteFacts } from './mirror-plan.mts';
import { globMatcher, objectKey, pathOfKey, plainPathProblem, staticPart } from './paths.mts';
import type { SyncRecord, SyncState } from './state.mts';
import type { StoreHandle } from './stores.mts';

export interface MirrorRow {
  /** The repository path of the file or the symlink. */
  path: string;
  key: string;
  /** The set folder that holds the path. */
  folder: string;
  link: boolean;
  local?: { entry: LocalEntry; digest: Digest };
  remote?: RemoteFacts;
  record?: SyncRecord;
  status: MirrorStatus;
}

/** What a scan of a mirror set reads: the checkout, its store, its sync state and the files that git tracks. */
export interface ScanInput {
  repo: string;
  store: StoreHandle;
  state: SyncState;
  tracked: ReadonlySet<string>;
}

export interface MirrorScan {
  rows: MirrorRow[];
  skipped: Skipped[];
  /** Store keys that pull refuses: no plain repository path. */
  refused: Skipped[];
  /** Local files that push refuses: the name looks like a secret. */
  secrets: Skipped[];
}

interface Listed {
  path: string;
  folder: string;
  link: boolean;
  facts: RemoteFacts;
}

/** The repository path and set folder of a store key, a refusal, or undefined for a key of no glob. */
function placeKey(store: StoreHandle, globs: readonly string[], key: string): Omit<Listed, 'facts'> | Skipped | undefined {
  const raw = pathOfKey(store.prefix, key);
  if (raw === undefined) return undefined;
  const link = raw.endsWith(LINK_SUFFIX);
  const path = link ? raw.slice(0, -LINK_SUFFIX.length) : raw;
  for (const glob of globs) {
    const m = globMatcher(glob).exec(path);
    if (m === null) continue;
    const problem = plainPathProblem(path);
    if (problem !== undefined) return { path: key, reason: `the key is no plain repository path: ${problem}` };
    return { path, folder: m[1] as string, link };
  }
  return undefined;
}

async function listStore(store: StoreHandle, globs: readonly string[], tracked: ReadonlySet<string>): Promise<{ listed: Map<string, Listed>; refused: Skipped[]; skipped: Skipped[] }> {
  const listed = new Map<string, Listed>();
  const refused: Skipped[] = [];
  const skipped: Skipped[] = [];
  const prefixes = new Set(globs.map((g) => staticPart(g)).map((s) => (s === '' ? (store.prefix === '' ? '' : `${store.prefix}/`) : `${objectKey(store.prefix, s)}/`)));
  for (const prefix of prefixes) {
    for await (const info of store.driver.list(prefix)) {
      if (listed.has(info.key) || refused.some((r) => r.path === info.key)) continue;
      const placed = placeKey(store, globs, info.key);
      if (placed === undefined) continue;
      if ('reason' in placed) refused.push(placed);
      else if (tracked.has(placed.path)) skipped.push({ path: placed.path, reason: 'git tracks this path; the store object stays in the store' });
      else listed.set(info.key, { ...placed, facts: remoteFacts(info, store) });
    }
  }
  return { listed, refused, skipped };
}

async function localDigest(entry: LocalEntry): Promise<Digest> {
  return entry.kind === 'file' ? fileDigest(entry.abs) : textDigest(entry.target);
}

/** Scans a mirror set against its store. A key with both sides and no record gets one `head`. */
export async function scanMirror(globs: readonly string[], input: ScanInput): Promise<MirrorScan> {
  const { repo, store, state } = input;
  const discovery = await discoverSet(repo, globs, input.tracked);
  const { listed, refused, skipped } = await listStore(store, globs, input.tracked);
  const rows = new Map<string, MirrorRow>();
  for (const entry of discovery.entries) {
    const link = entry.kind === 'symlink';
    const key = objectKey(store.prefix, link ? `${entry.path}${LINK_SUFFIX}` : entry.path);
    rows.set(key, { path: entry.path, key, folder: entry.folder, link, local: { entry, digest: await localDigest(entry) }, status: 'only-local' });
  }
  const secrets = new Set(discovery.refused.map((s) => s.path));
  for (const [key, item] of listed) {
    // A pull must not write over the local secret file that the scan left out.
    if (secrets.has(item.path)) continue;
    const row = rows.get(key) ?? { path: item.path, key, folder: item.folder, link: item.link, status: 'only-store' as const };
    rows.set(key, { ...row, remote: item.facts });
  }
  for (const row of rows.values()) await settle(store, state, row);
  return { rows: [...rows.values()].sort((a, b) => (a.path < b.path ? -1 : 1)), skipped: [...discovery.skipped, ...skipped], refused, secrets: discovery.refused };
}

async function settle(store: StoreHandle, state: SyncState, row: MirrorRow): Promise<void> {
  const record = state.get(store.name, row.key);
  if (record !== undefined) row.record = record;
  if (needsHead(row.local?.digest, row.remote, record)) {
    const info = await store.driver.head(row.key);
    if (info === null) delete row.remote;
    else row.remote = remoteFacts(info, store);
  }
  row.status = classify(row.local?.digest, row.remote, record);
}
