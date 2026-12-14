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
  /** The state of each probe. The status app writes a `ProbeState` of `states.mts` per name. */
  states: Record<string, SupplierState>;
  /** Epoch ms per key. The status app keeps its run claim here, as the end time of the claim. */
  alerts: Record<string, number>;
}

/**
 * Reads and writes the record of a chat. claim() and release() hold a named claim on the record,
 * so two replicas never run the same work at the same time.
 */
export interface StatusStore {
  load(chatId: string): Promise<StatusRecord | undefined>;
  save(record: StatusRecord, opts?: WriteOptions): Promise<void>;
  /**
   * Takes the claim `key` of the chat until `until` (epoch ms). It fails while another holder has
   * a claim that ends after `now`. A record that does not exist yet is created empty.
   */
  claim(chatId: string, key: string, now: number, until: number): Promise<boolean>;
  /** Ends the claim `key` that ends at `until`. A claim that another holder took since stays. */
  release(chatId: string, key: string, until: number): Promise<void>;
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

  async claim(chatId: string, key: string, now: number, until: number): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.insert(statusMessages).values({ chatId }).onConflictDoNothing({ target: statusMessages.chatId });
      const [row] = await tx.select().from(statusMessages).where(eq(statusMessages.chatId, chatId)).for('update');
      const alerts = row?.alerts ?? {};
      const held = alerts[key];
      if (held !== undefined && held > now) return false;
      await tx
        .update(statusMessages)
        .set({ alerts: { ...alerts, [key]: until }, updatedAt: this.clock.date() })
        .where(eq(statusMessages.chatId, chatId));
      return true;
    });
  }

  async release(chatId: string, key: string, until: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(statusMessages).where(eq(statusMessages.chatId, chatId)).for('update');
      if (row === undefined || row.alerts[key] !== until) return;
      const rest = Object.fromEntries(Object.entries(row.alerts).filter(([k]) => k !== key));
      await tx.update(statusMessages).set({ alerts: rest, updatedAt: this.clock.date() }).where(eq(statusMessages.chatId, chatId));
    });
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
