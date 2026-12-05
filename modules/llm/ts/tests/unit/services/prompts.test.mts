// The prompt folder: the format check, the loader, the render and the hash. Python renders the same
// fixture folder with Jinja2; fixtures/prompt-golden.json holds the Python result, and TS must match it.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NODE_DISK, type PromptDisk, PromptError, PromptLibrary, stripComments } from '../../../src/services/prompts.mts';
import { promptFileTests } from '../../../src/testing/index.mts';

const FIXTURES = fileURLToPath(new URL('../../../../fixtures/prompts', import.meta.url));
const GOLDEN = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../fixtures/prompt-golden.json', import.meta.url)), 'utf8')) as {
  renders: Array<{ name: string; variables: Record<string, unknown>; hash: string; task: string; messages: unknown[]; schema: unknown }>;
  faults: Record<string, string[]>;
};
const LIB = new PromptLibrary(FIXTURES);

function copied(): PromptLibrary {
  const dir = mkdtempSync(join(tmpdir(), 'lw-prompts-'));
  cpSync(join(FIXTURES, 'demo'), join(dir, 'demo'), { recursive: true });
  return new PromptLibrary(dir);
}

describe('prompt files, the same render as Python', () => {
  for (const g of GOLDEN.renders) {
    it(`${g.name} with ${JSON.stringify(g.variables)} renders as Jinja2 does`, () => {
      const r = LIB.load(g.name).messages(g.variables);
      expect(r.messages).toEqual(g.messages);
      expect(r.hash).toBe(g.hash);
      expect(r.task).toBe(g.task);
      expect(r.schema ?? null).toEqual(g.schema);
    });
  }

  for (const [file, faults] of Object.entries(GOLDEN.faults)) {
    it(`${file} has the same faults as in Python`, () => {
      expect(LIB.check(file)).toEqual(faults);
    });
  }
});

describe('the loader', () => {
  it('renders each block with its include and its table', () => {
    const r = LIB.load('demo/greet').messages({ name: 'Ann', mood: 'happy', items: ['a', 'b'] });
    expect(r.messages).toEqual([
      { role: 'system', content: 'You greet Ann.\nBe glad.' },
      { role: 'user', content: '- a\n- b\nBye, Ann.' },
    ]);
  });

  it('never reads a value as template syntax', () => {
    expect(LIB.load('demo/greet').render('system', { name: '{{ 7 * 7 }}{% if 1 %}', mood: 'flat' })).toBe('You greet {{ 7 * 7 }}{% if 1 %}.\nBe plain.');
  });

  it('refuses an unknown name and a fragment', () => {
    expect(() => LIB.load('demo/nope')).toThrow(/no prompt call/);
    expect(() => LIB.load('demo/_tail')).toThrow(/no prompt call/);
  });

  it('refuses a missing variable and an undeclared one', () => {
    expect(() => LIB.load('demo/greet').render('system', { name: 'Ann' })).toThrow(/needs mood/);
    expect(() => LIB.load('demo/greet').render('system', { name: 'Ann', mood: 'flat', tone: 'dry' })).toThrow(/not a declared variable/);
  });

  it('fails at the line that reads a value the table does not hold', () => {
    expect(() => LIB.load('demo/greet').render('system', { name: 'Ann', mood: 'absent' })).toThrow(PromptError);
  });

  it('refuses a bad file at load', () => {
    expect(() => LIB.load('bad/macro')).toThrow(/`macro` is outside/);
  });

  it('reads the schema, and the schema and the reads join the hash', () => {
    const call = LIB.load('demo/answer');
    expect(call.schema()['required']).toEqual(['ok']);
    expect(call.files).toEqual(['demo/answer.json', 'demo/answer.prompt', 'demo/other.yaml']);
  });

  it('moves the hash with a fragment and a table, and with nothing else', () => {
    // A library reads each file once, so each edit is read through a new library of the folder.
    const root = copied().root;
    const hash = () => new PromptLibrary(root).load('demo/greet').hash;
    const before = hash();
    writeFileSync(join(root, 'demo', 'other.yaml'), 'unread: changed\n');
    writeFileSync(join(root, 'demo', 'answer.prompt'), 'changed\n');
    expect(hash()).toBe(before);
    const tail = join(root, 'demo', '_tail.prompt');
    writeFileSync(tail, readFileSync(tail, 'utf8').replace('Bye', 'Farewell'));
    const afterFragment = hash();
    expect(afterFragment).not.toBe(before);
    const words = join(root, 'demo', 'words.yaml');
    writeFileSync(words, `${readFileSync(words, 'utf8')}sad: Be gentle.\n`);
    expect([before, afterFragment]).not.toContain(hash());
  });

  it('reads no file and walks no folder for a call that it loaded before', () => {
    const reads: string[] = [];
    const disk: PromptDisk = {
      read: (path) => (reads.push(`read ${path}`), NODE_DISK.read(path)),
      list: (dir) => (reads.push(`list ${dir}`), NODE_DISK.list(dir)),
      kind: (path) => (reads.push(`kind ${path}`), NODE_DISK.kind(path)),
    };
    const lib = new PromptLibrary(FIXTURES, {}, disk);
    const vars = { name: 'Ann', mood: 'happy', items: ['a'] };
    const first = lib.load('demo/greet').messages(vars);
    const afterFirst = reads.length;
    expect(afterFirst).toBeGreaterThan(0);
    expect(lib.load('demo/greet').messages(vars)).toEqual(first);
    expect(reads.slice(afterFirst)).toEqual([]);
  });

  it('refuses a code read of a table that the frontmatter does not list', () => {
    expect(() => LIB.load('demo/greet').table('demo/other')).toThrow(/reads does not list/);
    expect(LIB.load('demo/answer').table('demo/other')).toEqual({ unread: 'no render reads this table.' });
  });

  it('applies an override in place of the file, and the hash covers it', () => {
    const base = LIB.load('demo/greet');
    const tail = readFileSync(join(FIXTURES, 'demo', '_tail.prompt'), 'utf8').replace('Bye', 'Ciao');
    const over = LIB.withOverrides({ 'demo/_tail.prompt': tail }).load('demo/greet');
    expect(over.hash).not.toBe(base.hash);
    expect(over.messages({ name: 'Ann', mood: 'flat', items: [] }).messages.at(-1)?.content).toBe('\nCiao, Ann.');
  });

  it('removes comments the way Jinja2 with trim_blocks and lstrip_blocks does', () => {
    expect(stripComments('a\n  {# c #}\nb')).toBe('a\nb');
    expect(stripComments('a {# c #}\nb')).toBe('a b');
    expect(stripComments('a\n{#- c -#}\n\n b')).toBe('ab');
  });
});

// The format test that a project adds for its own folder, here on the good fixtures only.
promptFileTests(FIXTURES, (file) => file.startsWith('demo/'));
