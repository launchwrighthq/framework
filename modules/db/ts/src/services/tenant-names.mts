// Which physical table names belong to tenants, under the table map of one Db.
import { is, Table } from 'drizzle-orm';
import { resolveTableName, type TableMap } from './names.mts';
import { isLwTable, metaOf, registeredTables } from './table.mts';
import { isTenantTable, tableLabel } from './tenant.mts';

/** The key of the unaliased name on a drizzle table, which drizzle types leave out. */
const ORIGINAL_NAME = Symbol.for('drizzle:OriginalName');

let scanned = 0;
let found = false;

/** False in a process without a tenant table, where the dialect changes nothing. */
export function hasTenantTables(): boolean {
  const all = registeredTables();
  for (; !found && scanned < all.length; scanned++) found = isTenantTable(all[scanned]);
  return found;
}

/** The physical names of the tables of this process, as one Db names them. */
export class TableNames {
  private readonly tenant = new Map<string, string>();
  private readonly known = new Set<string>();
  private read = 0;

  /** `renames` holds the identifiers that the Db renames in each query: none with `renameBy: 'identity'`. */
  constructor(
    private readonly map: TableMap = {},
    private readonly renames: ReadonlyMap<string, string> = new Map(),
  ) {}

  /** `<module>.<key>` of the tenant table that the identifier `name` reads, or undefined. */
  tenantOf(name: string): string | undefined {
    this.refresh();
    return this.tenant.get(this.renames.get(name) ?? name);
  }

  /** The label of `t` when a declaration of its physical table says `tenant: true`. */
  tenantTable(t: Table): string | undefined {
    if (isTenantTable(t)) return tableLabel(t);
    if (!isLwTable(t)) return this.tenantOf((t as unknown as Record<symbol, string>)[ORIGINAL_NAME] as string);
    this.refresh();
    return this.tenant.get(resolveTableName(metaOf(t).module, metaOf(t).key, this.map));
  }

  /** True when `table()` declares the table that the identifier `name` reads, and no declaration gives it a tenant. */
  isShared(name: string): boolean {
    this.refresh();
    const physical = this.renames.get(name) ?? name;
    return this.known.has(physical) && !this.tenant.has(physical);
  }

  /** `source`, unless it is a tenant table, which the dialect filters itself. A second declaration of one is not filtered. */
  unfiltered(source: unknown): unknown {
    return is(source, Table) && isTenantTable(source) ? undefined : source;
  }

  private refresh(): void {
    const all = registeredTables();
    for (; this.read < all.length; this.read++) {
      const t = all[this.read];
      if (t === undefined) continue;
      const name = resolveTableName(metaOf(t).module, metaOf(t).key, this.map);
      this.known.add(name);
      if (isTenantTable(t)) this.tenant.set(name, tableLabel(t));
    }
  }
}
