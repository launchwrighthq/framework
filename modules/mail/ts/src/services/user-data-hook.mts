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
 * The outbox rows of the user: the rows that name `userId`, and the rows sent to one of `emails`
 * in the tenant or without a tenant. A row without a tenant that names another user stays, as the
 * address can belong to a user of another tenant. A recipient is a bare address or
 * `Name <address>`, and case does not count. The match uses no LIKE pattern, so `ann_x@` never
 * matches `annyx@`.
 */
function sentTo(tenantId: string, userId: string, emails: readonly string[]): SQL {
  const user = sql.identifier('user_id');
  const named = sql`${user} = ${userId}`;
  if (emails.length === 0) return named;
  const recipient = sql`lower(${sql.identifier('recipient')})`;
  const tenant = sql.identifier('tenant_id');
  const byAddress = sql.join(
    emails.map((e) => sql`${recipient} = ${e} or right(${recipient}, char_length(${`<${e}>`})) = ${`<${e}>`}`),
    sql` or `,
  );
  return sql`((${named}) or ((${byAddress}) and (${tenant} = ${tenantId} or (${tenant} is null and ${user} is null))))`;
}

/**
 * The hook (`order` 70):
 * - `export` gives the outbox rows of the user, without the payload, which can hold a one-time token.
 * - `erase` fails the pending rows with `mail.recipient.erased`, so no mail goes out, then hashes
 *   the recipient and sets the payload to the JSON `null` in every row of the user.
 * - No `restore`: a wiped row cannot come back.
 */
export const mailUserDataHook: UserDataHook<Db> = {
  module: 'mail',
  order: 70,
  async export({ tx, tenantId, userId, emails = [] }) {
    const rows = await exportRows(tx, outboxTable, sentTo(tenantId, userId, emails));
    return { outbox: rows.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'payload'))) };
  },
  async erase({ tx, tenantId, userId, now, emails = [] }) {
    const match = sentTo(tenantId, userId, emails);
    const name = sql.identifier(tx.tableName(outboxTable.module, outboxTable.key));
    await tx.execute(sql`update ${name} set state = 'failed', last_error = ${RECIPIENT_ERASED} where state = 'pending' and ${match}`);
    await eraseRows(tx, outboxTable, match, now);
  },
};
