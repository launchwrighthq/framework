import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sweep } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { checkDir, checkLayout, formatFinding } from '../../../src/index.mts';
import { cases, runTs, writeCases } from '../../support/layout-cases.mts';

describe('checkDir: the port of check_env_layout.py', () => {
  const directories = writeCases();

  it('gives the findings and the exit code of every layout case', async () => {
    await sweep(
      cases.map((item, index) => ({ name: item.name, index })),
      async ({ index }) => {
        const item = cases[index]!;
        const directory = directories[index]!;
        const found = (await checkDir(directory)).map((finding) => formatFinding(finding).replace(directory, '<dir>'));
        expect(found).toEqual(item.expected);
        expect((await runTs([directory])).code).toBe(item.exitCode);
      },
    );
  });

  it('every rule L1 to L7 has a failing case', () => {
    const rules = new Set(cases.flatMap((item) => item.expected.map((line) => line.split(' ')[1])));
    expect([...rules].sort()).toEqual(['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7']);
  });

  it('never prints a value of a live file', async () => {
    const index = cases.findIndex((item) => item.name === 'no value is printed');
    const { out } = await runTs([directories[index]!]);
    expect(out.length).toBeGreaterThan(5);
    expect(out.filter((line) => line.includes('s3cr3t') || line.includes('OLD_TOKEN'))).toEqual([]);
  });

  it('reports nothing for the digest file of an env push', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lw-env-layout-digest-'));
    const master = `${TOP}# Database\nDATABASE_URL=\n`;
    writeFileSync(join(directory, '.env.example'), master);
    writeFileSync(join(directory, '.env.production'), '# Database\nDATABASE_URL=postgres://u@127.0.0.1/app\n');
    for (const name of ['.env.production.pushed-secrets', '.env.production.pushed-backend', '.env.pushed-secrets']) {
      writeFileSync(join(directory, name), `${'a'.repeat(64)}\n`);
    }
    expect((await checkDir(directory)).map(formatFinding)).toEqual([]);
    expect((await runTs([directory])).code).toBe(0);
  });

  it('exits 2 and names a DIR that does not exist', async () => {
    const missing = join(tmpdir(), 'lw-env-layout-missing-dir');
    const { code, out, err } = await runTs([missing]);
    expect(code).toBe(2);
    expect(out).toEqual([]);
    expect(err).toEqual([`lw env check: not a directory: ${missing}`]);
  });
});

const TOP = '# Generated.\n#\n# Follow this file.\n\n';
const MASTER = `${TOP}# Database\n# The connection string.\nDATABASE_URL=\nDATABASE_POOL=5\n\n# Mail\nMAIL_FROM=\n`;

describe('checkLayout on text', () => {
  const rules = (text: string, master?: string) => checkLayout(text, master).map((finding) => `${finding.line} ${finding.rule}`);

  it('passes a clean master and a clean plain file', () => {
    expect(checkLayout(MASTER)).toEqual([]);
    expect(checkLayout('# Database\nDATABASE_URL=x\n\n# Mail\nMAIL_FROM=y\n', MASTER)).toEqual([]);
  });

  it('L1: a header with a colon', () => {
    expect(rules('# Database:\nDATABASE_URL=x\n', MASTER)).toContain('1 L1');
  });

  it('L2: an empty line inside a block', () => {
    expect(rules('# Database\nDATABASE_URL=x\n\nDATABASE_POOL=5\n', MASTER)).toContain('3 L2');
  });

  it('L3: a comment line in a plain file', () => {
    expect(rules('# Database\n# Prose.\nDATABASE_URL=x\n', MASTER)).toEqual(['2 L3']);
  });

  it('L4: a key out of the master order, with the key named', () => {
    const found = checkLayout('# Database\nDATABASE_POOL=1\nDATABASE_URL=x\n', MASTER);
    expect(found).toEqual([{ line: 3, key: 'DATABASE_URL', rule: 'L4', message: "key DATABASE_URL is out of the master's key order" }]);
  });

  it('L5: a master without the generated block', () => {
    expect(rules('DATABASE_URL=\n')).toContain('1 L5');
  });

  it('L6: a two-line key comment in the master', () => {
    expect(rules(MASTER.replace('# The connection', '# One.\n# The connection'))).toEqual(['6 L6']);
  });

  it('L7: an inline comment, with the key named', () => {
    expect(checkLayout('# Database\nDATABASE_URL=x # here\n', MASTER)).toEqual([
      { line: 2, key: 'DATABASE_URL', rule: 'L7', message: 'key DATABASE_URL carries an inline comment' },
    ]);
  });

  it('checks a plain file without a master for L1 to L3 and L7 only', () => {
    expect(rules('# Deploy\nDEPLOY_HOST=h\n', undefined)).toEqual(['2 L5']);
    expect(checkLayout('# Deploy\nDEPLOY_HOST=h\n', undefined, { plain: true })).toEqual([]);
  });

  it('accepts a key comment in the example of a pair and refuses a comment that is not above a key', () => {
    const example = '# Deploy\n# Host that the deploy run reaches\nDEPLOY_HOST=\nDEPLOY_USER=\n';
    expect(checkLayout(example, undefined, { pairExample: true })).toEqual([]);
    expect(checkLayout('# Deploy\n# One.\n# Two.\nDEPLOY_HOST=\n# Trailing.\n', undefined, { pairExample: true }).map((f) => `${f.line} ${f.rule}`)).toEqual(['2 L6', '5 L6']);
  });

  it('refuses a comment line in a plain file that a master with key comments orders', () => {
    const master = `${TOP}# Deploy\n# Host that the deploy run reaches\nDEPLOY_HOST=\n`;
    expect(rules('# Deploy\n# Host.\nDEPLOY_HOST=h\n', master)).toEqual(['2 L3']);
    expect(rules('# Deploy\nDEPLOY_HOST=h\n', master)).toEqual([]);
  });

  it('names a header by line unless the text is public', () => {
    expect(checkLayout('# Database\n', MASTER)[0]?.message).toBe('the block on line 1 has no key line');
    expect(checkLayout('# Database\n', MASTER, { public: true })[0]?.message).toBe("the block 'Database' has no key line");
  });
});
