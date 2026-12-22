// The syntax rules of tenant tables: the tenant option of each `table()` call, and the SQL text
// that names a tenant table. They read the syntax tree of one file and run no code.
import type * as TS from 'typescript';
import { type TypeScript, typescript } from './imports.mts';
import { sqlTables } from './sql-tables.mts';

/** One `table()` call of a schema file. */
export interface DeclaredTable {
  line: number;
  module: string;
  key: string;
  /** The value of the tenant option. Undefined: the text shows none. */
  tenant: boolean | undefined;
}

/** One place where the database client cannot filter a tenant table. */
export interface RawTableHit {
  line: number;
  /** The table that the SQL text names. Undefined for a view of the database that `sharedView()` does not mark. */
  table: string | undefined;
}

/** The functions that open a frame for SQL text. */
const BYPASS = new Set(['rawInTenant', 'acrossTenants']);
/** The functions that declare a view. */
const VIEWS = new Set(['pgView', 'pgMaterializedView']);

/** A parsed file with the names that the rules resolve. */
class SourceNames {
  private readonly source: TS.SourceFile;
  /** The local name of each import, with its exported name. */
  private readonly imports = new Map<string, string>();
  private readonly namespaces = new Set<string>();
  /** The value of each `const` name. A name with two declarations has none. */
  private readonly constants = new Map<string, TS.Expression | undefined>();

  constructor(
    readonly ts: TypeScript,
    file: string,
    text: string,
    /** The physical name of a table, for `tableName(module, key)`. */
    private readonly physical: (module: string, key: string) => string | undefined = () => undefined,
  ) {
    this.source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : undefined);
    this.visit((node) => {
      if (ts.isImportSpecifier(node)) this.imports.set(node.name.text, (node.propertyName ?? node.name).text);
      else if (ts.isNamespaceImport(node)) this.namespaces.add(node.name.text);
      else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && (node.parent.flags & ts.NodeFlags.Const) !== 0) {
        this.constants.set(node.name.text, this.constants.has(node.name.text) ? undefined : node.initializer);
      }
    });
  }

  visit(fn: (node: TS.Node) => void): void {
    const each = (node: TS.Node): void => {
      fn(node);
      this.ts.forEachChild(node, each);
    };
    each(this.source);
  }

  line(node: TS.Node): number {
    return this.source.getLineAndCharacterOfPosition(node.getStart(this.source)).line + 1;
  }

  /** The exported name of the import that `node` names, also through a namespace import. */
  imported(node: TS.Expression): string | undefined {
    const { ts } = this;
    if (ts.isIdentifier(node)) return this.imports.get(node.text);
    if (!ts.isPropertyAccessExpression(node) || !ts.isIdentifier(node.expression)) return undefined;
    return this.namespaces.has(node.expression.text) ? node.name.text : undefined;
  }

  /** `node` without parentheses and type assertions, and a `const` name as its value. */
  value(node: TS.Expression | undefined): TS.Expression | undefined {
    const { ts } = this;
    const seen = new Set<TS.Expression>();
    let at = node;
    while (at !== undefined && !seen.has(at)) {
      seen.add(at);
      if (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isSatisfiesExpression(at)) at = at.expression;
      else if (ts.isIdentifier(at)) at = this.constants.get(at.text);
      else return at;
    }
    return undefined;
  }

  /** The physical name that `tableName(module, key)` or `db.tableName(module, key)` gives for two texts. */
  tableNameCall(node: TS.Expression | undefined): string | undefined {
    const { ts } = this;
    const at = this.value(node);
    if (at === undefined || !ts.isCallExpression(at)) return undefined;
    const { expression } = at;
    if (this.imported(expression) !== 'tableName' && !(ts.isPropertyAccessExpression(expression) && expression.name.text === 'tableName')) return undefined;
    const [module, key] = [this.text(at.arguments[0]), this.text(at.arguments[1])];
    return module === undefined || key === undefined ? undefined : this.physical(module, key);
  }

  /**
   * The text of a string, a template or a `tableName()` call, with `?` for each other value in it.
   * Undefined for any other expression.
   */
  text(node: TS.Expression | undefined): string | undefined {
    const { ts } = this;
    const { PlusToken: plus } = ts.SyntaxKind;
    const at = this.value(node);
    if (at === undefined) return undefined;
    if (ts.isStringLiteralLike(at)) return at.text;
    if (ts.isTemplateExpression(at)) return at.head.text + at.templateSpans.map((s) => `${this.tableNameCall(s.expression) ?? ' ? '}${s.literal.text}`).join('');
    if (ts.isBinaryExpression(at) && at.operatorToken.kind === plus) return `${this.text(at.left) ?? ' ? '}${this.text(at.right) ?? ' ? '}`;
    return this.tableNameCall(at);
  }
}

/** The tenant option of the options argument `node`. The last property wins, as in the object. */
function tenantOption(names: SourceNames, node: TS.Expression | undefined): boolean | undefined {
  const { ts } = names;
  const options = names.value(node);
  if (options === undefined || !ts.isObjectLiteralExpression(options)) return undefined;
  let found: boolean | undefined;
  for (const p of options.properties) {
    if (ts.isSpreadAssignment(p)) found = tenantOption(names, p.expression) ?? found;
    else if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === 'tenant') {
      const kind = names.value(p.initializer)?.kind;
      found = kind === ts.SyntaxKind.TrueKeyword ? true : kind === ts.SyntaxKind.FalseKeyword ? false : undefined;
    }
  }
  return found;
}

/** The `table()` calls of a schema file whose module and key are text. */
export function declaredTables(file: string, text: string): DeclaredTable[] {
  if (!/\btable\b/.test(text)) return [];
  const names = new SourceNames(typescript(), file, text);
  const out: DeclaredTable[] = [];
  names.visit((node) => {
    if (!names.ts.isCallExpression(node) || names.imported(node.expression) !== 'table') return;
    const [module, key] = [names.text(node.arguments[0]), names.text(node.arguments[1])];
    if (module !== undefined && key !== undefined) out.push({ line: names.line(node), module, key, tenant: tenantOption(names, node.arguments[3]) });
  });
  return out;
}

/** True when `node` stands in an argument of `rawInTenant()` or `acrossTenants()`. */
function inBypass(names: SourceNames, node: TS.Node): boolean {
  for (let at = node; at.parent !== undefined; at = at.parent) {
    const { parent } = at;
    if (names.ts.isCallExpression(parent) && parent.expression !== at && BYPASS.has(names.imported(parent.expression) ?? '')) return true;
  }
  return false;
}

/** The tables that `node` names in a `sql` template, `sql.raw()`, `sql.identifier()` or `execute()` with a text. */
function tablesIn(names: SourceNames, node: TS.Node): Iterable<string> {
  const { ts } = names;
  if (ts.isTaggedTemplateExpression(node)) return names.imported(node.tag) === 'sql' ? sqlTables(names.text(node.template) ?? '') : [];
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return [];
  const method = node.expression.name.text;
  const text = names.text(node.arguments[0]);
  if (text === undefined) return [];
  if (method === 'execute') return sqlTables(text);
  if (names.imported(node.expression.expression) !== 'sql') return [];
  if (method === 'identifier' || (method === 'raw' && names.tableNameCall(node.arguments[0]) !== undefined)) return [text];
  return method === 'raw' ? sqlTables(text) : [];
}

/** The `pgView(...).existing()` calls that no `sharedView()` marks. The client does not know the tables behind such a view. */
function unmarkedViews(names: SourceNames): TS.Node[] {
  const { ts } = names;
  const marked = new Set<TS.Node | undefined>();
  const views: TS.Node[] = [];
  names.visit((node) => {
    if (!ts.isCallExpression(node)) return;
    const { expression } = node;
    if (names.imported(expression) === 'sharedView') marked.add(names.value(node.arguments[0]));
    if (!ts.isPropertyAccessExpression(expression) || expression.name.text !== 'existing') return;
    const view = names.value(expression.expression);
    if (view !== undefined && ts.isCallExpression(view) && VIEWS.has(names.imported(view.expression) ?? '')) views.push(node);
  });
  return views.filter((v) => !marked.has(v));
}

/**
 * The places of a file where the client cannot filter a tenant table: SQL text that names one
 * outside `rawInTenant()` and `acrossTenants()`, and a view of the database that `sharedView()`
 * does not mark. `physical` gives the name of each table in the database.
 */
export function rawTableHits(file: string, text: string, tenantTables: ReadonlySet<string>, physical: (module: string, key: string) => string): RawTableHit[] {
  const named = /\bsql\b|\.execute\b/.test(text) && (text.includes('tableName') || [...tenantTables].some((t) => text.includes(t)));
  if (!named && !/\bpg(?:Materialized)?View\b/.test(text)) return [];
  const names = new SourceNames(typescript(), file, text, physical);
  const out: RawTableHit[] = unmarkedViews(names).map((node) => ({ line: names.line(node), table: undefined }));
  names.visit((node) => {
    const found = [...tablesIn(names, node)].filter((t) => tenantTables.has(t));
    if (found.length === 0 || inBypass(names, node)) return;
    for (const table of found) out.push({ line: names.line(node), table });
  });
  return out.sort((a, b) => a.line - b.line);
}
