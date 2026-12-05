import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { i18nCommand } from '../../../src/commands/i18n.command.mts';
import { CATALOGS } from '../../support/paths.mts';

async function run(args: string[], cwd: string): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await i18nCommand.run(args, { cwd, out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out, err };
}

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lw-i18n-command-'));
  cpSync(CATALOGS, join(dir, 'locales'), { recursive: true });
  return dir;
}

describe('lw i18n', () => {
  it('is a command spec with a name and a summary', () => {
    expect(i18nCommand.name).toBe('i18n');
    expect(i18nCommand.summary.length).toBeGreaterThan(0);
  });

  it('check: lists drifted keys, missing keys per locale and invalid messages, and exits 1', async () => {
    const { code, out, err } = await run(['check'], project());
    expect(code).toBe(1);
    expect(err).toEqual([]);
    expect(out.slice(0, 5)).toEqual([
      'drifted common.nav.discover',
      'drifted common.old',
      'missing ru-RU account.signOut',
      'missing ru-RU account.title',
      'missing ru-RU common.nav.discover',
    ]);
    expect(out[5]).toMatch(/^invalid de-DE common.greeting: /);
    expect(out).toHaveLength(6);
  });

  it('hashes then check: a current manifest and complete catalogs exit 0', async () => {
    const dir = project();
    writeFileSync(join(dir, 'locales', 'de-DE', 'common.json'), JSON.stringify({ nav: { home: 'Start', discover: 'Entdecken' }, greeting: 'Hallo, {name}!', files: '{count, plural, one {# Datei} other {# Dateien}}' }));
    const hashed = await run(['hashes'], dir);
    expect(hashed.code).toBe(0);
    expect(hashed.out).toEqual([`wrote ${join(dir, 'locales', 'i18n.hashes.json')} (6 keys of en-US)`]);
    expect(Object.keys(JSON.parse(readFileSync(join(dir, 'locales', 'i18n.hashes.json'), 'utf8')))).toHaveLength(6);
    expect(await run(['check', '--locales', 'de-DE'], dir)).toEqual({ code: 0, out: ['6 keys checked, no findings'], err: [] });
  });

  it('check: names a missing manifest and exits 1', async () => {
    const dir = project();
    const { code, err } = await run(['check', '--manifest', 'none.json', '--source', 'en-US'], dir);
    expect(code).toBe(1);
    expect(err).toEqual([`no manifest at ${join(dir, 'none.json')}; run lw i18n hashes after the translations are current`]);
  });

  it('prints the usage and exits 2 for an unknown subcommand or flag', async () => {
    const dir = project();
    expect((await run(['print'], dir)).code).toBe(2);
    const bad = await run(['check', '--nope', 'x'], dir);
    expect(bad.code).toBe(2);
    expect(bad.err[0]).toMatch(/^lw i18n: Unknown option '--nope'/);
    expect(bad.err[1]).toMatch(/^usage: lw i18n segments/);
  });

  it('exits 1 with one line for a missing catalog folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-i18n-command-'));
    const { code, err } = await run(['check'], dir);
    expect(code).toBe(1);
    expect(err).toEqual([`lw i18n: cannot read the catalog folder ${join(dir, 'locales')}`]);
  });
});
