// The sync state of one checkout: per store and object key, the SHA-256 and the store version at
// the last pull or push. A mirror push and pull compare against it to find a change on each side.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { readJsonOrNull } from '@launchwrighthq/kernel/fs';

export const STATE_FILE = '.lw/assets/state.json';

const syncRecord = z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/), version: z.string().min(1) });
export type SyncRecord = z.infer<typeof syncRecord>;
const stateFile = z.strictObject({ version: z.literal(1), stores: z.record(z.string(), z.record(z.string(), syncRecord)) });

/** The records of one checkout, by store and object key. */
export class SyncState {
  constructor(private readonly stores: Record<string, Record<string, SyncRecord>> = {}) {}

  get(store: string, key: string): SyncRecord | undefined {
    const records = this.stores[store];
    return records !== undefined && Object.hasOwn(records, key) ? records[key] : undefined;
  }

  set(store: string, key: string, record: SyncRecord): void {
    (this.stores[store] ??= {})[key] = record;
  }

  toJSON(): z.infer<typeof stateFile> {
    return { version: 1, stores: this.stores };
  }
}

/** The state of the checkout at `root`. No file gives an empty state; a broken file throws `assets.state`. */
export async function readState(root: string): Promise<SyncState> {
  const file = join(root, STATE_FILE);
  const data = await readJsonOrNull(file);
  if (data === null) return new SyncState();
  const parsed = stateFile.safeParse(data);
  if (!parsed.success) throw new LaunchwrightError('assets.state', `${file} is not a sync state file; move it away to start a new state`, { cause: parsed.error, context: { file } });
  return new SyncState(parsed.data.stores);
}

/** Writes the state through a temporary file and a rename. */
export async function writeState(root: string, state: SyncState): Promise<void> {
  const file = join(root, STATE_FILE);
  const tmp = `${file}.tmp`;
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
    await rename(tmp, file);
  } catch (cause) {
    throw new LaunchwrightError('assets.state', `cannot write ${file}`, { cause, context: { file } });
  }
}
