// The spend import writes nothing before Save: its readers import no client of the server and call
// no network or browser store. Save is the call of the page, outside these files.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DIR = fileURLToPath(new URL('../../src/partner/console/spend-import/', import.meta.url));
const ALLOWED = new Set(['@launchwrighthq/kernel/errors', 'xlsx', 'tesseract.js']);
/** The build helper reads package files on disk and runs in Node only. */
const NODE_ONLY: Record<string, ReadonlySet<string>> = { 'ocr-assets.mts': new Set(['node:module', 'node:path']) };
const WRITES = /\bfetch\s*\(|XMLHttpRequest|sendBeacon|\blocalStorage\b|\bsessionStorage\b|indexedDB|WebSocket|EventSource/;

const files = readdirSync(DIR).filter((name) => name.endsWith('.mts'));
const specifiers = (text: string): string[] => [...text.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map((m) => m[1] ?? '');

describe('the spend import sources', () => {
  it('import only each other, the error base and the two readers', () => {
    const foreign = files.flatMap((name) =>
      specifiers(readFileSync(join(DIR, name), 'utf8'))
        .filter((s) => !s.startsWith('./') && !ALLOWED.has(s) && !(NODE_ONLY[name]?.has(s) ?? false))
        .map((s) => `${name}: ${s}`),
    );
    expect(foreign).toEqual([]);
  });

  it('call no network and no browser store of their own', () => {
    expect(files.filter((name) => WRITES.test(readFileSync(join(DIR, name), 'utf8')))).toEqual([]);
  });
});
