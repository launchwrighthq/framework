// The state of the status app per chat, in table `ops_status_message`.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { type SupplierState, statusMessages } from '../schema.mts';

/** What the status app keeps per chat between two runs. */
export interface StatusRecord {
  chatId: string;
  /** The status message that the next run edits. Null before the first post. */
  messageId: number | null;
  states: Record<string, SupplierState>;
  /** Epoch milliseconds of the last alert per change key. */
  alerts: Record<string, number>;
}

/** Reads and writes the record of a chat. */
export interface StatusStore {
  load(chatId: string): Promise<StatusRecord | undefined>;
  save(record: StatusRecord, opts?: WriteOptions): Promise<void>;
}

/** The store on table `ops_status_message`, one row per chat. */
export class DbStatusStore implements StatusStore {
  /** `clock` gives `updated_at`. */
  constructor(
    private readonly db: Db,
    private readonly clock: Clock = systemClock,
  ) {}

  async load(chatId: string): Promise<StatusRecord | undefined> {
    const [row] = await this.db.select().from(statusMessages).where(eq(statusMessages.chatId, chatId)).limit(1);
    return row ? { chatId: row.chatId, messageId: row.messageId, states: row.states, alerts: row.alerts } : undefined;
  }

  async save(r: StatusRecord, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).save(r);
    const values = { chatId: r.chatId, messageId: r.messageId, states: r.states, alerts: r.alerts };
    await this.db
      .insert(statusMessages)
      .values(values)
      .onConflictDoUpdate({ target: statusMessages.chatId, set: { messageId: r.messageId, states: r.states, alerts: r.alerts, updatedAt: this.clock.date() } });
  }
}
