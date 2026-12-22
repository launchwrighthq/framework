// The marks of an answer schema: which classes a schema holds, and what an answer keeps for a viewer
// who does not see a class.
import { z } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { dropMarked, markedField, markedRow, marksOf } from '../../../src/services/answer-marks.mts';

const none = (): boolean => false;
const all = (): boolean => true;
const sale = z.object({ kind: z.string() });
const isSale = (row: { kind: string }): boolean => row.kind === 'sale';

describe('marksOf', () => {
  it('finds the marks anywhere in a schema tree', () => {
    const schema = z.object({ rows: z.array(z.object({ sum: markedField('sales', z.number()) })), cost: markedField('costs', z.number()).nullable() });
    expect([...marksOf(schema)].sort()).toEqual(['costs', 'sales']);
    expect(marksOf(z.object({ visits: z.number() })).size).toBe(0);
  });

  it('ends on a schema that holds itself', () => {
    const node: z.ZodType = z.lazy(() => z.object({ sum: markedField('sales', z.number()), children: z.array(node) }));
    expect([...marksOf(node)]).toEqual(['sales']);
    expect(dropMarked(node, { sum: 1, children: [{ sum: 2, children: [] }] }, none)).toEqual({ children: [{ children: [] }] });
  });

  it('keeps the mark of a field that gets a description', () => {
    expect([...marksOf(z.object({ sum: markedField('sales', z.number()).describe('The sum') }))]).toEqual(['sales']);
  });
});

describe('dropMarked', () => {
  it('takes a hidden field out and keeps the input value as it was', () => {
    const value = { visits: 0, sum: 0 };
    const schema = z.object({ visits: z.number(), sum: markedField('sales', z.number()) });
    expect(dropMarked(schema, value, none)).toEqual({ visits: 0 });
    expect(value).toEqual({ visits: 0, sum: 0 });
    expect(dropMarked(schema, value, all)).toBe(value);
  });

  it('takes a hidden field out when its value is null', () => {
    expect(dropMarked(z.object({ last: markedField('sales', z.number().nullable()) }), { last: null }, none)).toEqual({});
  });

  it('takes hidden rows out of an array and a record', () => {
    const rows = z.object({ list: z.array(markedRow('sales', sale, isSale)), byId: z.record(z.string(), markedRow('sales', sale, isSale)) });
    const value = { list: [{ kind: 'sale' }, { kind: 'visit' }], byId: { a: { kind: 'sale' }, b: { kind: 'visit' } } };
    expect(dropMarked(rows, value, none)).toEqual({ list: [{ kind: 'visit' }], byId: { b: { kind: 'visit' } } });
  });

  it('gives null for a hidden row in a nullable field and undefined for a hidden answer', () => {
    const row = markedRow('sales', sale, isSale);
    expect(dropMarked(z.object({ last: row.nullable() }), { last: { kind: 'sale' } }, none)).toEqual({ last: null });
    expect(dropMarked(row, { kind: 'sale' }, none)).toBeUndefined();
    expect(dropMarked(z.object({ needed: row }), { needed: { kind: 'sale' } }, none)).toBeUndefined();
  });

  it('takes a hidden field out of the option of a union that holds the value', () => {
    const union = z.union([z.object({ a: z.number(), sum: markedField('sales', z.number()) }), z.object({ b: z.number() })]);
    expect(dropMarked(union, { a: 1, sum: 2 }, none)).toEqual({ a: 1 });
    expect(dropMarked(union, { b: 1 }, none)).toEqual({ b: 1 });
  });

  it('refuses a mark inside a schema type that it cannot drop from', () => {
    const tuple = z.tuple([markedField('sales', z.number())]);
    expect(() => dropMarked(tuple, [1], none)).toThrow(expect.objectContaining({ code: 'console.twin.mark' }));
  });
});
