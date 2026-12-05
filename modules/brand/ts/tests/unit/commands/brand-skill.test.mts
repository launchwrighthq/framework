// The lw-brand skill writes brand.json, the masters and a brand book that pass lw brand
// check. The test runs the `lw brand` lines of the skill's dry-run.sh on its fixture brief.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readModuleManifest } from '@launchwrighthq/harness';
import { describe, expect, it } from 'vitest';
import { briefSchema } from '../../../src/build/index.mts';
import { brandCommand } from '../../../src/commands/brand.command.mts';
import { SKILL_DIR } from '../../support/paths.mts';

const MODULE_DIR = join(SKILL_DIR, '../../..');
const FIXTURE_BRIEF = join(SKILL_DIR, 'dry-run/brief.json');

/** The `lw brand ...` lines of dry-run.sh, as argument lists, with its variables put in. */
function dryRunSteps(vars: Record<string, string>): string[][] {
  const script = readFileSync(join(SKILL_DIR, 'dry-run.sh'), 'utf8');
  return script
    .split('\n')
    .filter((line) => line.startsWith('lw brand '))
    .map((line) =>
      line
        .slice('lw '.length)
        .split(/\s+/)
        .map((word) => word.replace(/^"\$(\w+)"$/, (_, name: string) => vars[name] ?? `<unset ${name}>`)),
    );
}

/** `lw <args>`, where `args` starts with the word `brand`. */
async function run(args: string[], cwd: string): Promise<{ code: number; out: string[]; err: string[] }> {
  expect(args[0]).toBe('brand');
  const out: string[] = [];
  const err: string[] = [];
  const code = await brandCommand.run(args.slice(1), { cwd, out: (l) => out.push(l), err: (l) => err.push(l), config: {} });
  return { code, out, err };
}

async function dryRun(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'lw-brand-dry-'));
  for (const args of dryRunSteps({ slug: 'dry-run', root, brief: FIXTURE_BRIEF })) {
    const result = await run(args, process.cwd());
    expect({ args, ...result }).toMatchObject({ args, code: 0, err: [] });
  }
  return root;
}

describe('the lw-brand skill', () => {
  it('is registered in harness.toml with a SKILL.md named lw-brand', () => {
    const manifest = readModuleManifest('brand', MODULE_DIR);
    expect(manifest?.files.filter((f) => f.endsWith('/SKILL.md'))).toEqual(['harness/skills/lw-brand/SKILL.md']);
    expect(readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8')).toMatch(/^---\nname: lw-brand\ndescription: Use when /);
  });

  it('writes the six steps of spec 2.33 as a procedure', () => {
    const skill = readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8');
    const steps = [...skill.matchAll(/^## (\d)\. (.+)$/gm)].map((m) => `${m[1]}. ${m[2]}`);
    expect(steps).toEqual([
      '1. Brief',
      '2. Positioning and voice, then the name check',
      '3. Palette and type',
      '4. Logo directions, then the masters',
      '5. brand.json and the masters, then the build',
      '6. The brand book',
    ]);
  });

  it('names every key of the brief schema in the brief template, and its fixture brief passes the schema', () => {
    const template = readFileSync(join(SKILL_DIR, 'brief-template.md'), 'utf8');
    expect(Object.keys(briefSchema.shape).filter((key) => !template.includes(`\`${key}`))).toEqual([]);
    expect(briefSchema.safeParse(JSON.parse(readFileSync(FIXTURE_BRIEF, 'utf8'))).success).toBe(true);
  });
});

describe('the lw-brand dry run', () => {
  it('runs new, book, build and check, in that order', () => {
    expect(dryRunSteps({ slug: 's', root: 'r', brief: 'b' })).toEqual([
      ['brand', 'new', 's', '--root', 'r', '--brief', 'b', '--force'],
      ['brand', 'book', 's', '--root', 'r', '--brief', 'b', '--force'],
      ['brand', 'build', '--root', 'r'],
      ['brand', 'check', '--root', 'r'],
    ]);
  });

  it('writes brand.json, the masters and a brand book that pass lw brand check', async () => {
    const root = await dryRun();
    const brand = JSON.parse(readFileSync(join(root, 'brand/dry-run/brand.json'), 'utf8')) as Record<string, any>;
    expect(brand).toMatchObject({ name: 'Fieldnote', colors: { seed: '#2f5d8a', variant: 'tonal-spot' }, copy: { tagline: 'One list for the house.' } });
    expect(['logo-light.svg', 'logo-dark.svg', 'mark.svg', 'logo-square.svg'].filter((m) => !existsSync(join(root, 'brand/dry-run', m)))).toEqual([]);
    const book = readFileSync(join(root, 'docs/brand/dry-run.md'), 'utf8');
    expect([...book.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(['Voice', 'Palette', 'Type', 'Logo use', 'Do and do not']);
    expect(book).toContain('| Calm | Short sentences that state what happened. | Exclamation marks, alarms or urgency. |');
    expect(book).toMatch(/\| `on-primary` on `primary` \| \d+\.\d\d:1 \| \d+\.\d\d:1 \| 4\.5:1 \|/);
    expect(book).not.toContain('<!-- fill:');
    const html = readFileSync(join(root, 'docs/brand/dry-run.html'), 'utf8');
    expect(html).toContain('<h1>Fieldnote brand book</h1>');
    expect(html).toContain('<span class="sw" style="background:#');
    expect(await run(['brand', 'check', '--root', root], process.cwd())).toMatchObject({ code: 0 });
  });

  it('a brand book block that differs from brand.json fails the check, and the build repairs it', async () => {
    const root = await dryRun();
    const file = join(root, 'docs/brand/dry-run.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/\| `primary` \| `#[0-9a-f]{6}`/, '| `primary` | `#000000`'));
    const check = await run(['brand', 'check', '--root', root], process.cwd());
    expect(check.code).toBe(1);
    // The page comes from the book with its blocks rewritten, so only the Markdown differs.
    expect(check.out).toEqual(['docs/brand/dry-run.md: differs; run lw brand build']);
    await run(['brand', 'build', '--root', root], process.cwd());
    expect((await run(['brand', 'check', '--root', root], process.cwd())).code).toBe(0);
  });

  it('a book without a brief holds a fill marker in each prose section, and keeps its blocks', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lw-brand-book-'));
    await run(['brand', 'new', 'acme', '--root', root], process.cwd());
    expect((await run(['brand', 'book', 'acme', '--root', root], process.cwd())).code).toBe(0);
    const book = readFileSync(join(root, 'docs/brand/acme.md'), 'utf8');
    expect(book.match(/<!-- fill: /g)).toHaveLength(4);
    expect((await run(['brand', 'book', 'acme', '--root', root], process.cwd())).err[0]).toMatch(/docs\/brand\/acme\.md exists; edit it, or pass --force/);
    writeFileSync(join(root, 'docs/brand/acme.md'), book.replace('<!-- lw-brand:logo:end -->', ''));
    expect((await run(['brand', 'build', '--root', root], process.cwd())).err[0]).toMatch(/the logo block .* is missing; write the book again with lw brand book acme --force/);
  });
});
