// One pagination convention for list services and endpoints: `page` counts from 1 and
// `pageSize` runs from 1 to a limit. The console endpoints use this shape already.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';

/** The page size when the caller gives none. */
export const PAGE_SIZE_DEFAULT = 25;
/** The largest page size, unless a list sets its own `max`. */
export const PAGE_SIZE_MAX = 200;

/** One page of a list. */
export interface PageQuery {
  page: number;
  pageSize: number;
}

/** The page size limit and default of one list. */
export interface PageLimits {
  max?: number;
  size?: number;
}

/** A query that takes a limit and then an offset, such as a drizzle select. */
export interface Pageable<R> {
  limit(limit: number): { offset(offset: number): R };
}

function limitsOf(limits: PageLimits): { max: number; size: number } {
  const max = limits.max ?? PAGE_SIZE_MAX;
  const size = Math.min(limits.size ?? PAGE_SIZE_DEFAULT, max);
  if (!Number.isInteger(max) || max < 1) throw new LaunchwrightError('db.page.limits', `The page size limit ${max} must be an integer of 1 or more.`, { context: { max } });
  return { max, size };
}

/**
 * The input schema of a list endpoint: `page` (default 1) and `pageSize` (default 25, at most
 * 200). Spread `.shape` into the input object of the endpoint, beside its filters.
 */
export function pageInput(limits: PageLimits = {}) {
  const { max, size } = limitsOf(limits);
  return z.object({
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(max, { error: `The page size is ${max} at most.` }).default(size),
  });
}

/**
 * The limit and the offset of one page, after the check. A missing field takes its default.
 * Throws `db.page.invalid` for a page below 1 or a page size outside 1 to the limit.
 */
export function pageWindow(page: Partial<PageQuery>, limits: PageLimits = {}): { limit: number; offset: number } {
  const { max, size } = limitsOf(limits);
  const number = page.page ?? 1;
  const pageSize = page.pageSize ?? size;
  if (!Number.isInteger(number) || number < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > max) {
    throw new LaunchwrightError('db.page.invalid', `A page is an integer of 1 or more, with a page size from 1 to ${max}.`, { context: { page: number, pageSize, max } });
  }
  return { limit: pageSize, offset: (number - 1) * pageSize };
}

/** `query` limited to one page. Throws `db.page.invalid` as `pageWindow` does. */
export function paged<R>(query: Pageable<R>, page: Partial<PageQuery>, limits: PageLimits = {}): R {
  const { limit, offset } = pageWindow(page, limits);
  return query.limit(limit).offset(offset);
}

/** One page of rows and the count of every row that matches the filter. */
export interface Paged<T> {
  rows: T[];
  total: number;
}

/** The cursor text of a keyset page: base64url of the JSON array of the row key parts. */
export function encodeCursor(parts: readonly string[]): string {
  return Buffer.from(JSON.stringify(parts)).toString('base64url');
}

/** The parts of a cursor of `encodeCursor`. Throws `db.page.cursor` for text that is not a list of strings. */
export function decodeCursor(cursor: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch (cause) {
    throw new LaunchwrightError('db.page.cursor', 'The cursor is not valid. Pass the cursor of the previous page.', { cause });
  }
  if (!Array.isArray(parsed) || !parsed.every((part) => typeof part === 'string')) {
    throw new LaunchwrightError('db.page.cursor', 'The cursor is not valid. Pass the cursor of the previous page.');
  }
  return parsed;
}
