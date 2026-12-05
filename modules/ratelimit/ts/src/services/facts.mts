// The facts of a store error that are safe to log. A driver message can hold the SQL parameters or
// the command arguments, and so a bucket key with an email or an address. These facts never do.

/** The class and the code of the deepest cause: for example `DatabaseError` and SQLSTATE `42P01`. */
export interface ErrorFacts {
  errorClass: string;
  errorCode: string | undefined;
}

/** The class name and the `code` (a SQLSTATE, `ECONNREFUSED`, ...) of the deepest cause of `err`. */
export function errorFacts(err: unknown): ErrorFacts {
  let e: unknown = err;
  for (let depth = 0; depth < 5; depth += 1) {
    const next = (e as { cause?: unknown } | null | undefined)?.cause;
    if (next === undefined || next === null) break;
    e = next;
  }
  const errorClass = e instanceof Error ? e.name || e.constructor.name : typeof e;
  const code = (e as { code?: unknown } | null | undefined)?.code;
  return { errorClass, errorCode: typeof code === 'string' || typeof code === 'number' ? String(code) : undefined };
}

/** A short text of the facts for an error message: `DatabaseError 42P01`. */
export function factsText(err: unknown): string {
  const f = errorFacts(err);
  return f.errorCode === undefined ? f.errorClass : `${f.errorClass} ${f.errorCode}`;
}
