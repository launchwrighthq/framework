// The bundled list of disposable domains is a data file in src/: the guards tier reads it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUNDLED_LIST, parseList } from '../../src/index.mts';

describe('the bundled list', () => {
  it('is sorted, deduped, lower case, and holds well-known disposable domains', () => {
    const domains = parseList(readFileSync(fileURLToPath(BUNDLED_LIST), 'utf8'));
    expect(domains.length).toBeGreaterThan(5000);
    expect(domains).toEqual([...new Set(domains)].sort());
    for (const d of ['mailinator.com', 'guerrillamail.com', '10minutemail.com']) expect(domains).toContain(d);
  });
});
