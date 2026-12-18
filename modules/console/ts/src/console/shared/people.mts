// The names and emails of the user ids on a page of rows, read from `GET /users/:id` of `auth`, so a
// grid shows a person in place of an id. A page holds 25 rows by default, and each id reads once.
import { ConsoleApiError, type ConsoleClient } from '../../react/services/client.mts';

export interface Person {
  name: string;
  email: string | null;
}

/** May the operator read users: `auth` is installed and the operator holds `users.read`. */
export function canReadPeople(modules: readonly string[], can: (leaf: string) => boolean): boolean {
  return modules.includes('auth') && can('users.read');
}

/** A user id of `auth`. An actor such as a job or a seed has a name in its place, which `GET /users/:id` refuses with 400. */
const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The person of each distinct user id. An id that `auth` does not know, such as an API key or a
 * user of another tenant, has no entry; any other failure of a read goes up.
 */
export async function lookupPeople(client: ConsoleClient, ids: readonly (string | null | undefined)[], signal?: AbortSignal): Promise<Map<string, Person>> {
  const distinct = [...new Set(ids.filter((id): id is string => typeof id === 'string' && USER_ID.test(id)))];
  const found = await Promise.all(
    distinct.map(async (id) => {
      try {
        const user = await client.get<{ displayName: string; email: string | null }>(`/users/${encodeURIComponent(id)}`, undefined, signal);
        return [id, { name: user.displayName, email: user.email }] as const;
      } catch (err) {
        if (err instanceof ConsoleApiError && (err.status === 404 || err.status === 400)) return null;
        throw err;
      }
    }),
  );
  return new Map(found.filter((entry): entry is readonly [string, Person] => entry !== null));
}

/** The rows with the person of `idOf(row)` as `person`, or null. With `read` false, no read runs. */
export async function withPeople<R>(
  client: ConsoleClient,
  rows: readonly R[],
  idOf: (row: R) => string | null | undefined,
  opts: { read: boolean; signal?: AbortSignal },
): Promise<Array<R & { person: Person | null }>> {
  const found = opts.read ? await lookupPeople(client, rows.map(idOf), opts.signal) : new Map<string, Person>();
  return rows.map((row) => {
    const id = idOf(row);
    return { ...row, person: id ? (found.get(id) ?? null) : null };
  });
}
