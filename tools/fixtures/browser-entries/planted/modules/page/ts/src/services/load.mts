// A planted file with three findings: a static import, an import that keeps only types in its
// braces, and a dynamic import.
import { readFileSync } from 'node:fs';
import { type ParsedPath } from 'node:path';

export type Loaded = ParsedPath;

export async function load(file: string): Promise<string> {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}
