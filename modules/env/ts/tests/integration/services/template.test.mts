import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ORIGINAL_CHECKER, TEMPLATE } from '../../support/paths.mts';

describe('renderTemplate', () => {
  it('passes the original Python checker', () => {
    const directory = mkdtempSync(join(tmpdir(), 'lw-env-template-'));
    writeFileSync(join(directory, '.env.example'), readFileSync(TEMPLATE, 'utf8'));
    expect(execFileSync('python3', ['-I', ORIGINAL_CHECKER, directory], { encoding: 'utf8' })).toBe('');
  });
});
