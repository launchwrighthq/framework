import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures');
export const CATALOGS = join(FIXTURES, 'locales');

export function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as T;
}

export interface SegmentSet {
  locales: string[];
  legacy: Record<string, string>;
  defaultLocale: string;
  segments: Record<string, string>;
  fromSegment: Record<string, string | null>;
  match: Record<string, string | null>;
}

export interface SegmentCases {
  sets: Record<string, SegmentSet>;
  resolve: Array<{ set: string; path: string; cookie?: string; acceptLanguage?: string; expected: string }>;
}

export interface IcuCase {
  locale: string;
  message: string;
  values?: Record<string, string | number>;
  expected: string;
}
