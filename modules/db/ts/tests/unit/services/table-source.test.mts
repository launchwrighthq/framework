import { describe, expect, it } from 'vitest';
import { parseImported, planImport } from '../../../src/index.mts';
import { GROUPS, IMPORTED } from '../../support/imported-schema.mts';

const groups = new Map(Object.entries(GROUPS).flatMap(([g, tables]) => tables.map((t): [string, string] => [t, g])));
const catalogText = (): string => planImport(IMPORTED, { target: 'app.models:metadata', groups }).files[0]?.text ?? '';

describe('planImport', () => {
  it('writes one file per group and a table outside the map as a group of its own', () => {
    const plan = planImport(IMPORTED, { target: 'app.models:metadata', groups });
    expect(plan.files.map((f) => [f.file, f.tables])).toEqual([
      ['catalog.mts', ['orgs', 'products']],
      ['product_tags.mts', ['product_tags']],
    ]);
    const tags = plan.files[1]?.text ?? '';
    expect(tags).toContain(`import { products } from './catalog.mts';`);
    expect(tags).toContain(`primaryKey({ name: 'product_tags_pkey', columns: [t.productId, t.tag] })`);
  });

  it('writes the exact type, the check and the partial index', () => {
    const catalog = catalogText();
    expect(catalog).toContain(`import { type ExtraItem, check, col, foreignKey, index, sql, table, unique, uniqueIndex } from '@launchwrighthq/db';`);
    expect(catalog).toContain(`  price: col.sql<number>('double precision'),`);
    expect(catalog).toContain(`  createdAt: col.sql<Date>('timestamp').default(sql.raw('now()')),`);
    expect(catalog).toContain(`  tags: col.sql<string[]>('text[]').nullable(),`);
    expect(catalog).toContain(`index('ix_products_org_live').on(t.orgId).where(sql.raw('deleted_at IS NULL'))`);
    expect(catalog).toContain(`check('products_price_positive', sql.raw('price > 0'))`);
  });

  it('writes a unique constraint as unique() and a unique index as uniqueIndex()', () => {
    const catalog = catalogText();
    expect(catalog).toContain(`unique('orgs_slug_key').on(t.slug)`);
    expect(catalog).toContain(`uniqueIndex('ix_orgs_name').on(t.name)`);
  });

  it('keeps the ON DELETE and the ON UPDATE action of a foreign key', () => {
    expect(catalogText()).toContain(`foreignKey({ name: 'products_org_id_fkey', columns: [t.orgId], foreignColumns: [orgs.id] }).onDelete('cascade').onUpdate('cascade')`);
  });

  it('writes an enum column as col.enum with the values of the enum type', () => {
    expect(catalogText()).toContain(`  status: col.enum<'draft' | 'live'>('product_status', ['draft', 'live']),`);
  });

  it('reads an importer output without the constraint, on_update and enums fields', () => {
    const old = JSON.parse(JSON.stringify(IMPORTED)) as { enums?: unknown; tables: Array<{ indexes: Array<{ constraint?: boolean }>; foreign_keys: Array<{ on_update?: string | null }> }> };
    delete old.enums;
    for (const t of old.tables) {
      for (const i of t.indexes) delete i.constraint;
      for (const fk of t.foreign_keys) delete fk.on_update;
    }
    const catalog = planImport(parseImported(JSON.stringify(old)), { target: 'm:x', groups }).files[0]?.text ?? '';
    expect(catalog).toContain(`uniqueIndex('orgs_slug_key').on(t.slug)`);
    expect(catalog).toContain(`  status: col.sql<string>('product_status'),`);
  });

  it('lists each object that the snapshot cannot carry', () => {
    expect(planImport(IMPORTED, { target: 'app.models:metadata' }).unsupported).toEqual([
      { kind: 'enum', name: 'product_status', table: 'products' },
      { kind: 'table', name: 'events', table: 'events' },
      { kind: 'index', name: 'ix_products_tags', table: 'products' },
    ]);
  });

  it('refuses a group map that names a table the metadata does not have', () => {
    expect(() => planImport(IMPORTED, { target: 'm:x', groups: new Map([['ghosts', 'g']]) })).toThrow(expect.objectContaining({ code: 'db.import.groups' }));
  });
});
