// Records the SQL statements that a PGlite Db runs, also inside a transaction. A statement that
// runs while `outside()` holds a call is left out: the test puts the job dispatch of the queue there.
import type { Db } from '@launchwrighthq/db';

type Query = (...args: unknown[]) => Promise<unknown>;

interface Queryable {
  query: Query;
  transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>;
}

export interface StatementLog {
  /** The SQL text of each recorded statement, in order. */
  readonly statements: string[];
  /** Runs `fn` with recording off, for the statements of another module. */
  outside<T>(fn: () => Promise<T>): Promise<T>;
}

/** Starts recording the statements of `db`. `db` must be a PGlite Db. */
export function recordStatements(db: Db): StatementLog {
  const client = (db.orm as unknown as { $client: Queryable }).$client;
  const statements: string[] = [];
  let paused = 0;
  const wrapQuery = (target: Queryable): void => {
    const query = target.query.bind(target);
    target.query = (...args: unknown[]) => {
      if (paused === 0) statements.push(String(args[0]));
      return query(...args);
    };
  };
  wrapQuery(client);
  const transaction = client.transaction.bind(client);
  client.transaction = <T,>(fn: (tx: Queryable) => Promise<T>) =>
    transaction((tx) => {
      wrapQuery(tx);
      return fn(tx);
    });
  return {
    statements,
    async outside(fn) {
      paused += 1;
      try {
        return await fn();
      } finally {
        paused -= 1;
      }
    },
  };
}
