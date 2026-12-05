import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mailCommand } from '../../../src/index.mts';

const FIXTURES = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures');

/** A project folder with the fixture templates at mail/templates. */
function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lw-mail-'));
  cpSync(join(FIXTURES, 'templates'), join(dir, 'mail', 'templates'), { recursive: true });
  return dir;
}

async function run(args: string[], cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await mailCommand.run(args, { cwd, out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out, err };
}

describe('lw mail preview', () => {
  it('writes the HTML of a template with its preview.json to .lw/mail-preview', async () => {
    const dir = project();
    const { code, out, err } = await run(['preview', 'welcome', '--locale', 'de'], dir);
    expect({ code, err }).toEqual({ code: 0, err: [] });
    expect(out).toEqual(['wrote .lw/mail-preview/welcome.de.html (subject: Willkommen, Ada)']);
    const html = readFileSync(join(dir, '.lw/mail-preview/welcome.de.html'), 'utf8');
    expect(html).toContain('Sie haben 3 neue Nachrichten.');
    expect(html).toContain('href="https://app.example.com/start?ref=mail&amp;lang=en"');
  });

  it('takes --vars, --theme with --layouts and --out', async () => {
    const dir = project();
    writeFileSync(join(dir, 'vars.json'), JSON.stringify({ name: 'Grace', count: 1, url: 'https://x.example' }));
    const { code, out } = await run(
      ['preview', 'welcome', '--vars', 'vars.json', '--theme', 'brand', '--layouts', join(FIXTURES, 'layouts', 'brand'), '--out', 'out/w.html'],
      dir,
    );
    expect(code).toBe(0);
    expect(out).toEqual(['wrote out/w.html (subject: Welcome, Grace)']);
    expect(readFileSync(join(dir, 'out/w.html'), 'utf8')).toContain('brand-header');
  });

  it('prints the usage for bad arguments and the error code for a bad template', async () => {
    const dir = project();
    expect((await run(['preview'], dir)).code).toBe(2);
    expect((await run(['preview', 'welcome', '--colour', 'red'], dir)).code).toBe(2);
    const missing = await run(['preview', 'nope'], dir);
    expect(missing.code).toBe(1);
    expect(missing.err[0]).toMatch(/^mail\.template\.unknown: /);
    const noVars = await run(['preview', 'receipt'], dir);
    expect(noVars.err[0]).toMatch(/^mail\.template\.message: .*"id" was not provided/);
  });
});
