import type { ImportedSchema } from '../../src/index.mts';

/**
 * The importer output for a SQLAlchemy MetaData with a check constraint, a partial index, a float
 * column, a unique constraint, a composite primary key, a foreign key across groups with ON UPDATE,
 * a GIN index, an enum column and a table in another schema.
 */
export const IMPORTED: ImportedSchema = {
  tables: [
    {
      name: 'orgs',
      schema: null,
      columns: [
        { name: 'id', type: 'UUID', nullable: false, default: 'gen_random_uuid()', primary_key: true },
        { name: 'name', type: 'VARCHAR(120)', nullable: false, default: null, primary_key: false },
        { name: 'slug', type: 'TEXT', nullable: false, default: null, primary_key: false },
      ],
      checks: [],
      indexes: [
        { name: 'ix_orgs_name', columns: ['name'], unique: true, where: null, using: null, constraint: false },
        { name: 'orgs_slug_key', columns: ['slug'], unique: true, where: null, using: 'btree', constraint: true },
      ],
      foreign_keys: [],
    },
    {
      name: 'products',
      schema: null,
      columns: [
        { name: 'id', type: 'INTEGER', nullable: false, default: null, primary_key: true },
        { name: 'org_id', type: 'UUID', nullable: false, default: null, primary_key: false },
        { name: 'price', type: 'FLOAT', nullable: false, default: null, primary_key: false },
        { name: 'status', type: 'product_status', nullable: false, default: null, primary_key: false },
        { name: 'tags', type: 'TEXT[]', nullable: true, default: null, primary_key: false },
        { name: 'deleted_at', type: 'TIMESTAMP WITH TIME ZONE', nullable: true, default: null, primary_key: false },
        { name: 'created_at', type: 'TIMESTAMP WITHOUT TIME ZONE', nullable: false, default: 'now()', primary_key: false },
      ],
      checks: [{ name: 'products_price_positive', sql: 'price > 0' }],
      indexes: [
        { name: 'ix_products_org_live', columns: ['org_id'], unique: false, where: 'deleted_at IS NULL', using: null, constraint: false },
        { name: 'ix_products_tags', columns: ['tags'], unique: false, where: null, using: 'gin', constraint: false },
      ],
      foreign_keys: [{ name: 'products_org_id_fkey', columns: ['org_id'], ref_table: 'orgs', ref_columns: ['id'], on_delete: 'CASCADE', on_update: 'CASCADE' }],
    },
    {
      name: 'product_tags',
      schema: null,
      columns: [
        { name: 'product_id', type: 'INTEGER', nullable: false, default: null, primary_key: true },
        { name: 'tag', type: 'TEXT', nullable: false, default: null, primary_key: true },
      ],
      checks: [],
      indexes: [],
      foreign_keys: [{ name: 'product_tags_product_id_fkey', columns: ['product_id'], ref_table: 'products', ref_columns: ['id'], on_delete: null, on_update: null }],
    },
    {
      name: 'events',
      schema: 'audit',
      columns: [{ name: 'id', type: 'BIGINT', nullable: false, default: null, primary_key: true }],
      checks: [],
      indexes: [],
      foreign_keys: [],
    },
  ],
  enums: [{ name: 'product_status', values: ['draft', 'live'] }],
  unsupported: [{ kind: 'enum', name: 'product_status', table: 'products' }],
  shortened: [],
};

/** The group map of the import tests: `orgs` and `products` in `catalog`. */
export const GROUPS = { catalog: ['orgs', 'products'] };
