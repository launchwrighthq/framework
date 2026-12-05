import { describe, expect, it } from 'vitest';
import { LaunchwrightError } from '../../../src/index.mts';
import { parseCommandArgs, runCommand, UsageError } from '../../../src/services/args.mts';

const SPEC = { values: ['out', 'limit'], switches: ['check', 'dry-run'], repeated: ['rename'] } as const;
const parse = (argv: string[]) => parseCommandArgs(SPEC, argv);

describe('parseCommandArgs', () => {
  it('reads positionals, values in both forms and switches', () => {
    const args = parse(['set', 'a.b', '--out', 'x.json', '--limit=5', '--check']);
    expect(args.positionals).toEqual(['set', 'a.b']);
    expect(args.values).toEqual({ out: 'x.json', limit: '5' });
    expect([...args.switches]).toEqual(['check']);
  });

  it('keeps every value of a repeated flag in order', () => {
    expect(parse(['--rename', 'a=b', '--rename=c=d']).lists).toEqual({ rename: ['a=b', 'c=d'] });
  });

  it('gives an empty list for a repeated flag that is absent', () => {
    expect(parse([]).lists).toEqual({ rename: [] });
  });

  it('keeps the last value of a value flag given twice', () => {
    expect(parse(['--out', 'a', '--out', 'b']).values.out).toBe('b');
  });

  it('treats the words after a double dash as positionals', () => {
    expect(parse(['--', '--check']).positionals).toEqual(['--check']);
  });

  it('throws UsageError for an unknown flag', () => {
    expect(() => parse(['--nope'])).toThrowError(expect.objectContaining({ code: 'kernel.usage', message: expect.stringContaining('--nope') }));
  });

  it('throws UsageError for a value flag without a value', () => {
    expect(() => parse(['--out'])).toThrow(UsageError);
    expect(() => parse(['--out', '--check'])).toThrow(UsageError);
  });

  it('throws UsageError for a value on a switch', () => {
    expect(() => parse(['--check=yes'])).toThrow(UsageError);
  });

  it('reads a negative number after a value flag as its value', () => {
    expect(parse(['--limit', '-100123', '--out', '-0.5']).values).toEqual({ limit: '-100123', out: '-0.5' });
    expect(parse(['--rename', '-1', '--rename', '-2']).lists).toEqual({ rename: ['-1', '-2'] });
  });

  it('reads a negative number as a positional', () => {
    const args = parse(['set', 'a.b', '-3', '--check', '-4.25']);
    expect(args.positionals).toEqual(['set', 'a.b', '-3', '-4.25']);
    expect([...args.switches]).toEqual(['check']);
  });

  it('keeps a negative number after a double dash as it is', () => {
    expect(parse(['--', '-3', '--check']).positionals).toEqual(['-3', '--check']);
  });

  it('throws UsageError for a dash word that is not a negative number', () => {
    expect(() => parse(['-x'])).toThrow(UsageError);
    expect(() => parse(['--out', '-x'])).toThrow(UsageError);
    expect(() => parse(['-3e5'])).toThrow(UsageError);
  });
});

describe('UsageError', () => {
  it('is a LaunchwrightError with the kernel.usage code', () => {
    const err = new UsageError('--limit must be a positive integer');
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect(err).toMatchObject({ code: 'kernel.usage', name: 'UsageError', message: '--limit must be a positive integer' });
  });
});

describe('runCommand', () => {
  it('gives exit code 2 with the usage lines for a UsageError', async () => {
    const lines: string[] = [];
    const code = await runCommand(() => Promise.reject(new UsageError('no subcommand')), { err: (l) => lines.push(l), lines: ['usage: lw demo'], prefix: 'lw demo: ' });
    expect({ code, lines }).toEqual({ code: 2, lines: ['lw demo: no subcommand', 'usage: lw demo'] });
  });

  it('gives exit code 1 with the code and the message of another LaunchwrightError', async () => {
    const lines: string[] = [];
    const code = await runCommand(
      () => {
        throw new LaunchwrightError('demo.failed', 'it broke');
      },
      { err: (l) => lines.push(l) },
    );
    expect({ code, lines }).toEqual({ code: 1, lines: ['demo.failed: it broke'] });
  });

  it('lets an error that is no LaunchwrightError go up', async () => {
    await expect(runCommand(() => Promise.reject(new TypeError('bug')), { err: () => undefined })).rejects.toThrow('bug');
  });
});
