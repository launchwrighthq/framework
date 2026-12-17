// A state mirror on an object store: one sealed object per state version of a root.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { SealedBox } from '@launchwrighthq/secrets';
import { readAll, type StorageDriver } from '@launchwrighthq/storage';
import type { StateMirror, StateRef, StateVersion } from '../drivers/tfstate/contract.mts';
import { copyStatus, parseState, stateText } from './state-file.mts';

/** The default number of copies of one root that a mirror keeps. */
export const DEFAULT_MIRROR_KEEP = 50;

const SUFFIX = '.tfstate.sealed';
/** The `hash` metadata of a copy whose `sha256` is the sha256 of the canonical state. */
const CANONICAL = 'canonical-1';
const NAME = /^(\d{10})-([0-9a-f]{16})\.tfstate\.sealed$/;

export interface ObjectMirrorOptions {
  name: string;
  required?: boolean;
  storage: StorageDriver;
  /** The box that seals each copy before `put` and opens it after `get`. */
  box: SealedBox;
  /** The key prefix, such as `<project>/<environment>`. */
  prefix: string;
  /** The copies of one root that the mirror keeps. The oldest go after a new copy is written. */
  keep?: number;
  /** False for a store that keeps no object metadata, such as `bunny`: the facts then come from the opened copy. */
  metadata?: boolean;
}

/** One object of a root, as its key gives it. */
interface Entry {
  key: string;
  serial: number;
  /** The last change time of the list entry, in ISO 8601. */
  time?: string;
}

/** The object key of one copy: `<prefix>/<root>/<serial padded to 10>-<first 16 hex of sha256>.tfstate.sealed`. */
export function mirrorObjectKey(prefix: string, root: string, serial: number, sha: string): string {
  return `${prefix}/${root}/${String(serial).padStart(10, '0')}-${sha.slice(0, 16)}${SUFFIX}`;
}

/** The AAD of a sealed copy. It binds the copy to its root and serial, so a renamed object does not open. */
function aad(root: string, serial: number): string {
  return `deploy.tfstate:${root}:${serial}`;
}

/** Sealed copies of each state version on a `StorageDriver`. The list of the store is the index. */
export class ObjectStateMirror implements StateMirror {
  readonly name: string;
  readonly required: boolean;
  private readonly keep: number;

  constructor(private readonly opts: ObjectMirrorOptions) {
    this.name = opts.name;
    this.required = opts.required ?? false;
    this.keep = opts.keep ?? DEFAULT_MIRROR_KEEP;
    if (!Number.isInteger(this.keep) || this.keep < 1) {
      throw new LaunchwrightError('deploy.state.config', `Mirror ${opts.name}: keep must be a whole number of 1 or more`, { context: { mirror: opts.name, keep: this.keep } });
    }
  }

  async versions(ref: StateRef): Promise<StateVersion[]> {
    const out: StateVersion[] = [];
    for (const entry of await this.entries(ref)) out.push(await this.facts(ref, entry));
    return out;
  }

  async write(ref: StateRef, state: Uint8Array, meta: { run: string }): Promise<'written' | 'present'> {
    const facts = parseState(state);
    const entries = await this.entries(ref);
    const newest = entries.at(-1);
    const same = entries.findLast((e) => e.serial === facts.serial);
    const status = copyStatus(
      this.name,
      ref.root,
      facts,
      newest === undefined ? undefined : await this.facts(ref, newest),
      same === undefined ? undefined : await this.facts(ref, same),
    );
    if (status === 'present') return 'present';
    const key = mirrorObjectKey(this.opts.prefix, ref.root, facts.serial, facts.sha256);
    const metadata = { lineage: facts.lineage, serial: String(facts.serial), sha256: facts.sha256, hash: CANONICAL, run: meta.run };
    await this.opts.storage.put(key, this.opts.box.seal(stateText(state), aad(ref.root, facts.serial)), {
      contentType: 'text/plain',
      ...(this.opts.metadata === false ? {} : { metadata }),
    });
    await this.prune([...entries, { key, serial: facts.serial }].sort(bySerial));
    return 'written';
  }

  async read(ref: StateRef, serial?: number): Promise<Uint8Array> {
    const entries = await this.entries(ref);
    const entry = serial === undefined ? entries.at(-1) : entries.findLast((e) => e.serial === serial);
    if (entry === undefined) throw this.missing(ref, serial);
    return this.open(ref, entry);
  }

  /** The objects of a root, oldest first. A key in another form is not a copy and is left out. */
  private async entries(ref: StateRef): Promise<Entry[]> {
    const dir = `${this.opts.prefix}/${ref.root}/`;
    const out: Entry[] = [];
    for await (const item of this.opts.storage.list(dir)) {
      const match = NAME.exec(item.key.slice(dir.length));
      if (match?.[1] !== undefined) out.push({ key: item.key, serial: Number(match[1]), ...(item.lastModified ? { time: item.lastModified.toISOString() } : {}) });
    }
    return out.sort(bySerial);
  }

  /**
   * The facts of one copy: from the object metadata, else from the opened copy. A copy whose
   * metadata holds the sha256 of its bytes, not of the canonical state, opens too. The time comes
   * from the list, else from `head`.
   */
  private async facts(ref: StateRef, entry: Entry): Promise<StateVersion> {
    let time = entry.time;
    if (this.opts.metadata !== false) {
      const info = await this.opts.storage.head(entry.key);
      time ??= info?.lastModified?.toISOString();
      const meta = info?.metadata;
      if (meta?.lineage !== undefined && meta.sha256 !== undefined && meta.hash === CANONICAL) return { lineage: meta.lineage, serial: entry.serial, sha256: meta.sha256, ...(time ? { time } : {}) };
    }
    const facts = parseState(await this.open(ref, entry));
    return { lineage: facts.lineage, serial: facts.serial, sha256: facts.sha256, ...(time ? { time } : {}) };
  }

  private async open(ref: StateRef, entry: Entry): Promise<Uint8Array> {
    const body = await this.opts.storage.get(entry.key);
    if (body === null) throw this.missing(ref, entry.serial);
    const sealed = (await readAll(body)).toString('utf8');
    try {
      return Buffer.from(this.opts.box.open(sealed, aad(ref.root, entry.serial)), 'utf8');
    } catch (cause) {
      throw new LaunchwrightError('deploy.state.open', `Mirror ${this.name} cannot open serial ${entry.serial} of root ${ref.root}: check the seal key`, {
        cause,
        context: { mirror: this.name, root: ref.root, serial: entry.serial },
      });
    }
  }

  /** Deletes the oldest copies past `keep`. */
  private async prune(entries: Entry[]): Promise<void> {
    for (const entry of entries.slice(0, Math.max(0, entries.length - this.keep))) await this.opts.storage.delete(entry.key);
  }

  private missing(ref: StateRef, serial: number | undefined): LaunchwrightError {
    const what = serial === undefined ? 'no copy' : `no copy of serial ${serial}`;
    return new LaunchwrightError('deploy.state.missing', `Mirror ${this.name} holds ${what} of root ${ref.root}`, {
      context: { mirror: this.name, root: ref.root, ...(serial !== undefined ? { serial } : {}) },
    });
  }
}

function bySerial(a: Entry, b: Entry): number {
  return a.serial - b.serial || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}
