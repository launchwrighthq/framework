// Saved console preferences per tenant and user: DataGrid column layouts, the dashboard layout.
import { and, eq } from 'drizzle-orm';
import { type Db, scopedQuery, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { preferences } from '../schema.mts';

/** A preference key: lower case, digits and `.`, `_`, `:`, `-`, 1 to 128 characters. */
export const PREFERENCE_KEY = /^[a-z0-9][a-z0-9._:-]{0,127}$/;

/** Who owns a preference. */
export interface PreferenceOwner {
  tenantId: string;
  userId: string;
}

export interface PreferenceService {
  /** The stored value, or null when the user saved none. */
  get(owner: PreferenceOwner, key: string): Promise<unknown>;
  /** Stores the value. A null value deletes the row. Throws `console.preference.key` and `console.preference.size`. */
  put(owner: PreferenceOwner, key: string, value: unknown, opts?: WriteOptions): Promise<void>;
  /** Deletes the value. True when a row was there. */
  remove(owner: PreferenceOwner, key: string, opts?: WriteOptions): Promise<boolean>;
}

function checkKey(key: string): void {
  if (!PREFERENCE_KEY.test(key)) {
    throw new LaunchwrightError('console.preference.key', `Preference key "${key}" is not valid. Use lower case letters, digits and . _ : -, at most 128 characters.`, {
      context: { key },
    });
  }
}

/** The preference store on the project database. `consoleProvider` binds it under `CONSOLE_PREFERENCES`. */
export class PreferenceStore implements PreferenceService {
  constructor(
    protected readonly db: Db,
    protected readonly maxBytes: number,
    protected readonly clock: Pick<Clock, 'date'> = systemClock,
  ) {}

  async get(owner: PreferenceOwner, key: string): Promise<unknown> {
    checkKey(key);
    const row = await scopedQuery(this.db, preferences, tenantScope(owner.tenantId)).first(eq(preferences.userId, owner.userId), eq(preferences.key, key));
    return row === undefined ? null : row.value;
  }

  async put(owner: PreferenceOwner, key: string, value: unknown, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).put(owner, key, value);
    checkKey(key);
    if (value === null || value === undefined) {
      await this.remove(owner, key);
      return;
    }
    const bytes = new TextEncoder().encode(JSON.stringify(value)).length;
    if (bytes > this.maxBytes) {
      throw new LaunchwrightError('console.preference.size', `Preference "${key}" has ${bytes} bytes. The limit is ${this.maxBytes} (config console.preferences.maxBytes).`, {
        context: { key, bytes, maxBytes: this.maxBytes },
      });
    }
    const row = tenantScope(owner.tenantId).stamp({ userId: owner.userId, key, value });
    await this.db
      .insert(preferences)
      .values(row)
      .onConflictDoUpdate({ target: [preferences.tenantId, preferences.userId, preferences.key], set: { value: row.value, updatedAt: this.clock.date() } });
  }

  async remove(owner: PreferenceOwner, key: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).remove(owner, key);
    checkKey(key);
    const rows = await scopedQuery(this.db, preferences, tenantScope(owner.tenantId)).delete(and(eq(preferences.userId, owner.userId), eq(preferences.key, key)));
    return rows.length > 0;
  }
}
