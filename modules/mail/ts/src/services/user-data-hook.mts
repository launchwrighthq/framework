// The user data hook of `mail`. An outbox row names its recipient by address, not by user id, so
// the hook matches the emails that the erasure reads before it wipes the user row.
import { type Db, type ErasableTable, erasableTables, eraseRows, exportRows, type UserDataHook } from '@launchwrighthq/db';
import { type SQL, sql } from 'drizzle-orm';
import { mailOutbox } from '../schema.mts';

/** The error code of a pending row whose recipient was erased. */
export const RECIPIENT_ERASED = 'mail.recipient.erased';

/** The erasure facts of `mail_outbox`. */
const outboxTable = erasableTables([mailOutbox])[0] as ErasableTable;

/**
 * The outbox rows of the tenant, or without a tenant, sent to one of `emails`. A recipient is a
 * bare address or `Name <address>`, and case does not count. The match uses no LIKE pattern, so
 * `ann_x@` never matches `annyx@`.
 */
function sentTo(tenantId: string, emails: readonly string[]): SQL {
  const recipient = sql`lower(${sql.identifier('recipient')})`;
  const tenant = sql.identifier('tenant_id');
  const byAddress = sql.join(
    emails.map((e) => sql`${recipient} = ${e} or right(${recipient}, char_length(${`<${e}>`})) = ${`<${e}>`}`),
    sql` or `,
  );
  return sql`(${byAddress}) and (${tenant} = ${tenantId} or ${tenant} is null)`;
}

/**
 * The hook (`order` 70):
 * - `export` gives the outbox rows sent to the user's emails, without the payload, which can hold
 *   a one-time token.
 * - `erase` fails the pending rows with `mail.recipient.erased`, so no mail goes out, then hashes
 *   the recipient and sets the payload to the JSON `null` in every row sent to the user's emails.
 * - No `restore`: a wiped row cannot come back.
 */
export const mailUserDataHook: UserDataHook<Db> = {
  module: 'mail',
  order: 70,
  async export({ tx, tenantId, emails = [] }) {
    if (emails.length === 0) return { outbox: [] };
    const rows = await exportRows(tx, outboxTable, sentTo(tenantId, emails));
    return { outbox: rows.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'payload'))) };
  },
  async erase({ tx, tenantId, now, emails = [] }) {
    if (emails.length === 0) return;
    const match = sentTo(tenantId, emails);
    const name = sql.identifier(tx.tableName(outboxTable.module, outboxTable.key));
    await tx.execute(sql`update ${name} set state = 'failed', last_error = ${RECIPIENT_ERASED} where state = 'pending' and ${match}`);
    await eraseRows(tx, outboxTable, match, now);
  },
};
