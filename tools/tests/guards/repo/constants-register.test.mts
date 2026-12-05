// The constant register (`REGISTER` below) stays true: each constant holds
// the value of its row, and each config key of a TS section has the default of its row.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';
import { tsSections } from './support/ts-sections.mts';

const REGISTER = join(ROOT, 'docs', 'constants.md');
const CLASSES = new Set(['protocol', 'policy']);

interface Row {
  constant: string;
  file: string;
  value: number;
  kind: string;
  key: string;
  keyDefault: string;
}

const strip = (cell: string): string => cell.trim().replace(/^`|`$/g, '');

function rows(): Row[] {
  const lines = readFileSync(REGISTER, 'utf8').split('\n').filter((l) => /^\| [a-z-]+ \| `/.test(l));
  return lines.map((line) => {
    const [, , constant, file, value, kind, key, keyDefault] = line.split('|').map(strip);
    return { constant: constant!, file: file!, value: Number(value), kind: kind!, key: key ?? '', keyDefault: keyDefault ?? '' };
  });
}

/** The value of an expression of numbers with `**`, `<<`, `*` and `+`, else undefined. */
function evaluate(expr: string): number | undefined {
  if (!/^[0-9 .*+<]+$/.test(expr)) return undefined;
  const powers = expr
    .replace(/([0-9.]+)\s*\*\*\s*([0-9]+)/g, (_, a: string, b: string) => String(Number(a) ** Number(b)))
    .replace(/([0-9]+)\s*<<\s*([0-9]+)/g, (_, a: string, b: string) => String(Number(a) * 2 ** Number(b)));
  return powers.split('+').reduce((sum, term) => sum + term.split('*').reduce((product, factor) => product * Number(factor), 1), 0);
}

/** The constants of a source file by name, with each arithmetic value worked out. */
function constants(file: string): Map<string, number> {
  const out = new Map<string, number>();
  const assignment = /^(?:export )?(?:const )?([A-Z][A-Z0-9_]*)(?:: [a-z]+)? = ([0-9A-Z_ .*+<]+n?);?$/gm;
  for (const [, name, raw] of readFileSync(join(ROOT, file), 'utf8').matchAll(assignment)) {
    let expr = raw!.replace(/n$/, '').replaceAll('_', '');
    for (const [known, value] of out) expr = expr.replace(new RegExp(`\\b${known.replaceAll('_', '')}\\b`, 'g'), String(value));
    const value = evaluate(expr);
    if (value !== undefined) out.set(name!, value);
  }
  return out;
}

interface Def {
  type: string;
  innerType?: z.ZodType;
  in?: z.ZodType;
  out?: z.ZodType;
  shape?: Record<string, z.ZodType>;
  defaultValue?: unknown;
}

const defOf = (s: z.ZodType): Def => (s as unknown as { _zod: { def: Def } })._zod.def;

/** The default of the key at `path` below `schema`, through wrappers and pipes. */
function keyDefault(schema: z.ZodType, path: readonly string[]): unknown {
  const def = defOf(schema);
  if (path.length === 0 && def.type === 'default') return def.defaultValue;
  if (def.innerType) return keyDefault(def.innerType, path);
  if (def.type === 'pipe') return keyDefault(defOf(def.in!).type === 'transform' ? def.out! : def.in!, path);
  if (def.type === 'object' && path.length > 0) {
    const next = def.shape?.[path[0]!];
    return next === undefined ? undefined : keyDefault(next, path.slice(1));
  }
  return undefined;
}

describe('constant register', () => {
  it('classes each row as protocol or policy and gives each policy row a key column', () => {
    const all = rows();
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((r) => !CLASSES.has(r.kind) || (r.kind === 'policy' && r.key === '')).map((r) => r.constant)).toEqual([]);
  });

  it('holds the value of each constant as its source file sets it', () => {
    const wrong = rows().flatMap((r) => {
      const actual = constants(r.file).get(r.constant);
      return actual === r.value ? [] : [`${r.file} ${r.constant}: register ${r.value}, source ${actual}`];
    });
    expect(wrong).toEqual([]);
  });

  it('gives each config key of a TS section the default of its row', async () => {
    const sections = await tsSections();
    const keyed = rows().filter((r) => r.kind === 'policy' && r.key !== 'none' && !r.key.includes('<') && !r.key.includes('Python only'));
    expect(keyed.length).toBeGreaterThan(10);
    const wrong = keyed.flatMap((r) => {
      const [section, ...path] = r.key.split('.') as [string, ...string[]];
      const schema = sections[section];
      const found = schema === undefined ? undefined : keyDefault(schema, path);
      return found === Number(r.keyDefault) ? [] : [`${r.key}: register ${r.keyDefault}, schema ${String(found)}`];
    });
    expect(wrong).toEqual([]);
  });
});
