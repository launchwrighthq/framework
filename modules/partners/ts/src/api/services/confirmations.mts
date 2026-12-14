// The second step of a two-step write. `issue` gives a one-time code that names what the first step
// quoted, and `spend` takes it back once, in one statement, so two replicas never both spend it.
// `remember` and `seen` hold a previewed body, so a save runs only after its preview.
import { randomText, sha256Hex, stableJson } from '@launchwrighthq/api';
import type { Db } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, eq, gt, isNull, lte } from 'drizzle-orm';
import { partnerApiConfirmations, type PartnerRow } from '../../schema.mts';

/** How long a code or a preview lives. */
export const CONFIRMATION_MS = 600_000;

/** The person and the tool that a confirmation binds. */
export interface ConfirmationKey {
  partner: PartnerRow;
  personId: string;
  tool: string;
}

export class ApiConfirmations {
  constructor(
    protected readonly db: Db,
    protected readonly clock: Clock = systemClock,
  ) {}

  private base(k: ConfirmationKey) {
    return { tenantId: k.partner.tenantId, partnerId: k.partner.id, personId: k.personId, tool: k.tool };
  }

  private where(k: ConfirmationKey, kind: 'code' | 'preview', hash: string) {
    return and(
      eq(partnerApiConfirmations.partnerId, k.partner.id),
      eq(partnerApiConfirmations.personId, k.personId),
      eq(partnerApiConfirmations.tool, k.tool),
      eq(partnerApiConfirmations.kind, kind),
      eq(partnerApiConfirmations.hash, hash),
      gt(partnerApiConfirmations.expiresAt, this.clock.date()),
    );
  }

  /** A new one-time code for `payload`. The table keeps its SHA-256. */
  async issue(k: ConfirmationKey, payload: Record<string, unknown>): Promise<{ code: string; expiresAt: Date }> {
    const code = randomText(24);
    const expiresAt = new Date(this.clock.now() + CONFIRMATION_MS);
    await this.db.insert(partnerApiConfirmations).values({ ...this.base(k), kind: 'code', hash: sha256Hex(code), payload, expiresAt });
    return { code, expiresAt };
  }

  /** The payload of a live code of this person and tool, and the code is spent. Null for any other code. */
  async spend(k: ConfirmationKey, code: string): Promise<Record<string, unknown> | null> {
    const [row] = await this.db
      .update(partnerApiConfirmations)
      .set({ spentAt: this.clock.date() })
      .where(and(this.where(k, 'code', sha256Hex(code)), isNull(partnerApiConfirmations.spentAt)))
      .returning({ payload: partnerApiConfirmations.payload });
    return row?.payload ?? null;
  }

  /** Keeps a previewed body of this person and tool for 10 minutes. */
  async remember(k: ConfirmationKey, body: unknown): Promise<void> {
    const expiresAt = new Date(this.clock.now() + CONFIRMATION_MS);
    await this.db.insert(partnerApiConfirmations).values({ ...this.base(k), kind: 'preview', hash: sha256Hex(stableJson(body ?? null)), expiresAt });
  }

  /** True when this person previewed the same body with this tool in the last 10 minutes. */
  async seen(k: ConfirmationKey, body: unknown): Promise<boolean> {
    const [row] = await this.db
      .select({ id: partnerApiConfirmations.id })
      .from(partnerApiConfirmations)
      .where(this.where(k, 'preview', sha256Hex(stableJson(body ?? null))))
      .limit(1);
    return row !== undefined;
  }

  /** Deletes the rows of every partner that ended before `before`. Gives the count. */
  async prune(before: Date): Promise<number> {
    const rows = await this.db.delete(partnerApiConfirmations).where(lte(partnerApiConfirmations.expiresAt, before)).returning({ id: partnerApiConfirmations.id });
    return rows.length;
  }
}
