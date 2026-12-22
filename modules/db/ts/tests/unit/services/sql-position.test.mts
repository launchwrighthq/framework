import { describe, expect, it } from 'vitest';
import { SqlPosition } from '../../../src/services/sql-position.mts';

/** The tables of `parts`: a string is SQL text, `{ id }` an identifier, and null an operand. */
function tables(parts: Array<string | { id: string } | null>, start: 'table' | 'expression' = 'expression'): string[] {
  const out: string[] = [];
  const position = new SqlPosition((name, by) => out.push(`${by}:${name}`), start);
  for (const part of parts) {
    if (part === null) position.operand();
    else if (typeof part === 'string') position.text(part);
    else position.identifier(part.id);
  }
  position.end();
  return out;
}

const T = { id: 't' };

describe('SqlPosition', () => {
  it.each<[string, Array<string | { id: string } | null>, string[]]>([
    ['a table and its alias', ['select a from ', T, ' x where ', { id: 'c' }, ' = 1'], ['identifier:t']],
    ['a schema', ['select 1 from ', { id: 's' }, '.', T], ['identifier:t']],
    ['plain and quoted text', ['select 1 from Orders o, "My ""Table"""'], ['text:orders', 'text:My "Table"']],
    ['a list after a join', ['from a join b on (a.x = b.x), ', T], ['text:a', 'text:b', 'identifier:t']],
    ['a list after an operand', ['from ', null, ', ', T], ['identifier:t']],
    ['a word in two pieces', ['delete fr', 'om ', T], ['identifier:t']],
    ['a comment in two pieces', ['from /* one ', 'from two */ ', T], ['identifier:t']],
    ['nested and line comments', ['from /* a /* b */ c */ -- from x\n', T], ['identifier:t']],
    ['words between', ['truncate table only ', T, '; drop table if exists ', { id: 'u' }], ['identifier:t', 'identifier:u']],
    ['a union', ['select 1 from a union select 1 from ', T], ['text:a', 'identifier:t']],
  ])('finds the table names after %s', (_title, parts, found) => {
    expect(tables(parts)).toEqual(found);
  });

  it.each<[string, Array<string | { id: string } | null>]>([
    ['a column list', ['select a, ', T, ' order by a, ', T]],
    ['a string', ["select 'from ", T, "'"]],
    ['a dollar string and an escape string', ['select $x$ from a $x$, ', "E'\\' from b', ", T]],
    ['is distinct from', ['select a is distinct from ', T]],
    ['the from of a function', ['select extract(year from ', T, '), trim(both from ', T, ')']],
    ['a comment', ['select 1 -- from ', T, '\n']],
  ])('finds no table in %s', (_title, parts) => {
    expect(tables(parts)).toEqual([]);
  });

  it('takes the first name of a fragment that stands after from', () => {
    expect(tables([T, ' x, ', { id: 'u' }], 'table')).toEqual(['identifier:t', 'identifier:u']);
  });
});
