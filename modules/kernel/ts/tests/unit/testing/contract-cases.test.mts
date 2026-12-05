import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LaunchwrightError } from '../../../src/index.mts';
import { defineContract } from '../../../src/testing/index.mts';

const file = new URL('../../../../fixtures/contract-file/cases.json', import.meta.url);
const echo = { name: 'echoes the input', run: () => undefined };

async function runCase(suite: ReturnType<typeof defineContract<object>>, name: string): Promise<unknown> {
  const found = suite.cases.find((c) => c.name === name);
  if (!found) throw new Error(`no case ${name}`);
  return found.run({});
}

describe('defineContract with a cases file', () => {
  it('refuses a code case that the cases file lacks', () => {
    let error: unknown;
    try {
      defineContract('toy', '1', [{ name: 'x', run: () => undefined }], { casesFile: file });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('kernel.contract.case');
    expect((error as LaunchwrightError).message).toContain('"x"');
    expect((error as LaunchwrightError).message).toContain(fileURLToPath(file));
  });

  it('refuses a cases file of another kind or spec version', () => {
    expect(() => defineContract('other', '1', [echo], { casesFile: file })).toThrow(/kind/);
    expect(() => defineContract('toy', '2', [echo], { casesFile: file })).toThrow(/specVersion/);
  });

  it('lists the cases in file order', () => {
    const suite = defineContract<object>('toy', '1', [echo], { casesFile: file });
    expect(suite.cases.map((c) => c.name)).toEqual(['echoes the input', 'wraps the input', 'has no code and no data']);
  });

  it('runs a data case through the data function', async () => {
    const passing = defineContract<object>('toy', '1', [echo], { casesFile: file, data: async () => ({ b: 2, c: 3 }) });
    await expect(runCase(passing, 'wraps the input')).resolves.toBeUndefined();
    const failing = defineContract<object>('toy', '1', [echo], { casesFile: file, data: async () => ({ b: 1 }) });
    await expect(runCase(failing, 'wraps the input')).rejects.toThrow();
  });

  it('passes the file input to the data function', async () => {
    const seen: unknown[] = [];
    const suite = defineContract<object>('toy', '1', [echo], {
      casesFile: file,
      data: async (_d, input) => {
        seen.push(input);
        return { b: 2 };
      },
    });
    await runCase(suite, 'wraps the input');
    expect(seen).toEqual([{ a: 1 }]);
  });

  it('compares a non-object expect with strict equality', async () => {
    const expectFile = new URL('../../../../fixtures/contract-file/expect.json', import.meta.url);
    const rows: [string, unknown, unknown[]][] = [
      ['returns a number', 5, [6, '5', true, null]],
      ['returns null', null, [0, {}, '', undefined]],
      ['returns an array', [1, { a: 2 }], [[1], [1, { a: 2, b: 3 }], { 0: 1, 1: { a: 2 } }]],
      ['returns true', true, [1, 'true', null]],
    ];
    const viaData = (target: string, value: unknown): Promise<unknown> => {
      const codeName = target === 'returns a number' ? 'returns null' : 'returns a number';
      const suite = defineContract<object>('toy', '1', [{ name: codeName, run: () => undefined }], {
        casesFile: expectFile,
        data: async () => value,
      });
      return runCase(suite, target);
    };
    for (const [name, pass, fails] of rows) {
      await expect(viaData(name, pass)).resolves.toBeUndefined();
      for (const bad of fails) await expect(viaData(name, bad)).rejects.toThrow();
    }
  });

  it('fails a file case that has neither code nor data', async () => {
    const suite = defineContract<object>('toy', '1', [echo], { casesFile: file });
    await expect(runCase(suite, 'has no code and no data')).rejects.toMatchObject({ code: 'kernel.contract.missing' });
  });
});
