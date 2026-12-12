// Error helpers of `auth`. Every refusal is an `HttpError`, so a route gives its status as it is.
import { HttpError } from '@launchwrighthq/http';
import type { z } from '@launchwrighthq/kernel';

/** An `HttpError` with an `auth.*` code. */
export function authError(status: number, code: string, message: string, opts?: { cause?: unknown; headers?: Record<string, string>; fields?: Record<string, unknown> }): HttpError {
  return new HttpError(status, code, message, opts);
}

/** The one answer for a wrong credential, so a caller cannot learn which part was wrong. */
export function invalidCredentials(cause?: unknown): HttpError {
  return authError(401, 'auth.credentials.invalid', 'The credentials are not valid', cause === undefined ? undefined : { cause });
}

/** `start` of a method without the `start` capability. */
export function unsupported(method: string, step: string): HttpError {
  return authError(400, 'auth.method.unsupported', `Sign-in method "${method}" has no ${step} step`);
}

/** Parses method or route input. A bad input gives 400 `auth.input.invalid` with the first field named. */
export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const field = issue?.path.map(String).join('.') ?? '';
  return failInput(field, issue?.message ?? 'is not valid', r.error);
}

function failInput(field: string, message: string, cause: unknown): never {
  throw authError(400, 'auth.input.invalid', field === '' ? `The input ${message}` : `Field "${field}" ${message}`, { cause });
}
