import { describe, expect, it } from 'vitest';
import { sqlTables } from '../../../src/services/sql-tables.mts';

const names = (sql: string): string[] => [...sqlTables(sql)].sort();

describe('sqlTables', () => {
  it.each([
    ['select * from orders where number = 1', ['orders']],
    ['select 1 from public."orders" o, Lines as l where o.id = l.id', ['lines', 'orders']],
    ['select 1 from (select 1 from orders) x, lines', ['lines', 'orders']],
    ['select 1 from a left join orders on a.id = orders.a_id', ['a', 'orders']],
    ['insert into orders (number) values (1) on conflict do update set number = 2', ['orders']],
    ['update only orders set number = 1 from lines', ['lines', 'orders']],
    ['delete from orders using lines where true', ['lines', 'orders']],
    ['truncate table orders, lines', ['lines', 'orders']],
    ['with recent as (select * from orders) select * from recent', ['orders', 'recent']],
    ['select 1 from ? , orders', ['orders']],
  ])('reads the tables of %s', (sql, expected) => {
    expect(names(sql)).toEqual(expected);
  });

  it('leaves out columns, aliases, strings and comments', () => {
    const sql = "select count(*) as orders, t.orders, 'from orders' /* from orders */ from t -- from orders\n where t.orders is distinct from orders";
    expect(names(sql)).toEqual(['t']);
  });
});
