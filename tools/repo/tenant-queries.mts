// The queries of module source on a table with a `tenantId` column that hold no tenant condition.
// The scan reads the syntax tree only. It follows a condition through local variables, `.push()`
// calls, and functions and methods of the same module. It cannot follow a table that arrives as a
// function parameter. tools/fixtures/tenant-queries/allowed.txt lists the known queries.
//   node --import tsx tools/repo/tenant-queries.mts     print every finding as list lines
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import ts from 'typescript';
import { sourceFiles } from './function-length.mts';

export const ALLOW_LIST = join('tools', 'fixtures', 'tenant-queries', 'allowed.txt');

/** The chain methods that take a table as their first argument, with the name in a list line. */
const TABLE_CALLS = new Map([['from', 'select'], ['$count', 'count'], ['update', 'update'], ['delete', 'delete']]);
const JOINS = new Set(['innerJoin', 'leftJoin', 'rightJoin', 'fullJoin', 'crossJoin']);
/** The comparisons whose first argument can be the tenant column. */
const COMPARISONS = new Set(['eq', 'inArray', 'isNull', 'isNotNull']);
/** The helpers of `db` that give a tenant condition. */
const SCOPES = new Set(['tenantScope', 'scopedQuery']);
/** The helpers that give the table of their first argument. */
const TABLE_WRAPPERS = new Set(['alias', 'withDeleted']);

/** The parsed module sources, with the module-level names of each module. */
interface Tree {
  files: ts.SourceFile[];
  /** `<module>:<const name>` of each table with a tenant column that the Db does not filter. */
  tables: Set<string>;
  /** `<module>:<name>` of each module-level function and variable. */
  names: Map<string, ts.Node>;
  /** `<module>:<name>` of each class method, for a call on an object of another class. */
  methods: Map<string, ts.Node[]>;
  /** The nodes that a finished search found to hold no tenant condition. */
  clean: Set<ts.Node>;
}

const moduleOf = (file: string): string => file.split('/')[1] ?? '';

/** The property `name` of an object literal, or undefined. */
const property = (node: ts.Node | undefined, name: string): ts.ObjectLiteralElementLike | undefined =>
  node !== undefined && ts.isObjectLiteralExpression(node) ? node.properties.find((p) => p.name !== undefined && ts.isIdentifier(p.name) && p.name.text === name) : undefined;

/** True for `table(module, key, { tenantId: ... })` without the option `tenant: true`. */
function isModuleTenantTable(node: ts.Expression | undefined): boolean {
  if (node === undefined || !ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'table') return false;
  if (property(node.arguments[2], 'tenantId') === undefined) return false;
  return !node.arguments.slice(3).some((arg) => {
    const option = property(arg, 'tenant');
    return option !== undefined && ts.isPropertyAssignment(option) && option.initializer.kind === ts.SyntaxKind.TrueKeyword;
  });
}

function readTree(root: string): Tree {
  const paths = sourceFiles(root).ts.filter((f) => f.startsWith('modules/') && !f.includes('/src/testing/'));
  const files = paths.map((f) => ts.createSourceFile(f, readFileSync(join(root, f), 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  const tables = new Set<string>();
  const names = new Map<string, ts.Node>();
  const methods = new Map<string, ts.Node[]>();
  for (const file of files) {
    const module = moduleOf(file.fileName);
    for (const statement of file.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) names.set(`${module}:${statement.name.text}`, statement);
      for (const member of ts.isClassDeclaration(statement) ? statement.members.filter(ts.isMethodDeclaration) : []) {
        const key = `${module}:${member.name.getText()}`;
        methods.set(key, [...(methods.get(key) ?? []), member]);
      }
      if (!ts.isVariableStatement(statement)) continue;
      for (const d of statement.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        names.set(`${module}:${d.name.text}`, d);
        if (isModuleTenantTable(d.initializer)) tables.add(`${module}:${d.name.text}`);
      }
    }
  }
  return { files, tables, names, methods, clean: new Set() };
}

/** The names that a plain or destructured binding binds. */
const boundNames = (b: ts.BindingName): string[] => (ts.isIdentifier(b) ? [b.text] : b.elements.flatMap((e) => (ts.isBindingElement(e) ? boundNames(e.name) : [])));

const declared = new WeakMap<ts.Block | ts.SourceFile, Map<string, ts.Node>>();

/** The functions, variables and imports that the statements of a scope declare, by name. */
function declarationsIn(scope: ts.Block | ts.SourceFile): Map<string, ts.Node> {
  const known = declared.get(scope);
  if (known !== undefined) return known;
  const out = new Map<string, ts.Node>();
  for (const s of scope.statements) {
    if (ts.isFunctionDeclaration(s) && s.name !== undefined) out.set(s.name.text, s);
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) for (const name of boundNames(d.name)) out.set(name, d);
    const bindings = ts.isImportDeclaration(s) ? s.importClause?.namedBindings : undefined;
    if (bindings !== undefined && ts.isNamedImports(bindings)) for (const e of bindings.elements) out.set(e.name.text, e);
  }
  declared.set(scope, out);
  return out;
}

/** The variable, parameter, function or import that `name` means at `at`, searched outward by scope. */
function declarationOf(name: string, at: ts.Node): ts.Node | undefined {
  for (let scope: ts.Node | undefined = at.parent; scope !== undefined; scope = scope.parent) {
    if (ts.isFunctionLike(scope)) {
      const parameter = scope.parameters.find((p) => boundNames(p.name).includes(name));
      if (parameter !== undefined) return parameter;
    }
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
    const found = declarationsIn(scope).get(name);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** `<module>:<name>` of an import, for a relative path or a framework package. */
function importKey(spec: ts.ImportSpecifier): string {
  const from = (spec.parent.parent.parent.moduleSpecifier as ts.StringLiteral).text;
  const framework = /^@launchwrighthq\/([\w-]+)/.exec(from)?.[1];
  const module = framework ?? (from.startsWith('.') ? moduleOf(spec.getSourceFile().fileName) : from);
  return `${module}:${(spec.propertyName ?? spec.name).text}`;
}

/** The tenant table that an expression names, as its const name, or undefined. */
function tableOf(tree: Tree, node: ts.Expression | undefined, depth = 0): string | undefined {
  if (node === undefined || depth > 5) return undefined;
  if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) return tableOf(tree, node.expression, depth + 1);
  const module = moduleOf(node.getSourceFile().fileName);
  if (ts.isCallExpression(node)) {
    if (!ts.isIdentifier(node.expression)) return undefined;
    if (TABLE_WRAPPERS.has(node.expression.text)) return tableOf(tree, node.arguments[0], depth + 1);
    // A function such as `jobsTable(db)` gives the physical name of the table `jobs`.
    const base = /^(\w+)Table$/.exec(node.expression.text)?.[1];
    return base !== undefined && tree.tables.has(`${module}:${base}`) ? base : undefined;
  }
  if (ts.isPropertyAccessExpression(node)) return tree.tables.has(`${module}:${node.name.text}`) ? node.name.text : undefined;
  if (!ts.isIdentifier(node)) return undefined;
  const d = declarationOf(node.text, node);
  if (d === undefined) return undefined;
  if (ts.isImportSpecifier(d)) return tree.tables.has(importKey(d)) ? importKey(d).split(':')[1] : undefined;
  if (!ts.isVariableDeclaration(d)) return undefined;
  return isModuleTenantTable(d.initializer) ? node.text : tableOf(tree, d.initializer, depth + 1);
}

/** The text of a template, with each expression as its source. */
const templateText = (node: ts.TemplateLiteral): string =>
  ts.isNoSubstitutionTemplateLiteral(node) ? node.text : node.head.text + node.templateSpans.map((s) => `\${${s.expression.getText()}}${s.literal.text}`).join('');

const isSql = (node: ts.Node): node is ts.TaggedTemplateExpression => ts.isTaggedTemplateExpression(node) && /^sql\b/.test(node.tag.getText());

/** True when the SQL text compares the tenant column. */
const comparesTenant = (text: string): boolean => /(?:\btenant_id\b|\.tenantId\})\s*(?:=|in\b|is\b)|=\s*(?:\w+\.)?tenant_id\b/i.test(text);

/** The member `name` of the class around `at`. */
function memberOf(name: string, at: ts.Node): ts.Node | undefined {
  let c: ts.Node | undefined = at;
  while (c !== undefined && !ts.isClassLike(c)) c = c.parent;
  return c?.members.find((m) => m.name?.getText() === name);
}

/** The arguments of each `<name>.push()` in `scope`. */
function pushedTo(name: string, scope: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && n.expression.getText() === `${name}.push`) out.push(...n.arguments);
    ts.forEachChild(n, visit);
  };
  visit(scope);
  return out;
}

/** The nodes that hold the value of a name: its initializer or body, and what is pushed to an array. */
function valuesOf(tree: Tree, node: ts.Identifier): ts.Node[] {
  const d = declarationOf(node.text, node);
  if (d === undefined) return [];
  if (ts.isImportSpecifier(d)) {
    const found = tree.names.get(importKey(d));
    return found === undefined ? [] : [found];
  }
  if (ts.isFunctionDeclaration(d)) return [d];
  if (!ts.isVariableDeclaration(d) || d.initializer === undefined) return [];
  return [d.initializer, ...(ts.isArrayLiteralExpression(d.initializer) ? pushedTo(node.text, d.parent.parent.parent) : [])];
}

/** True for a call that gives a tenant condition: a `db` helper, a comparison of the tenant column, or a method that gets the tenant. */
function isTenantCall(tree: Tree, node: ts.CallExpression, seen: Set<ts.Node>): boolean {
  const { expression, arguments: args } = node;
  const name = ts.isIdentifier(expression) ? expression.text : ts.isPropertyAccessExpression(expression) ? expression.name.text : '';
  if (SCOPES.has(name)) return true;
  const isColumn = (a: ts.Expression | undefined): a is ts.PropertyAccessExpression => a !== undefined && ts.isPropertyAccessExpression(a) && a.name.text === 'tenantId';
  if (COMPARISONS.has(name) && isColumn(args[0])) return true;
  if (args.some((a) => isColumn(a) && tableOf(tree, a.expression) !== undefined)) return true;
  if (!ts.isPropertyAccessExpression(expression) || !args.some((a) => /\btenantId\b/.test(a.getText()))) return false;
  const found = tree.methods.get(`${moduleOf(node.getSourceFile().fileName)}:${name}`) ?? [];
  return found.some((m) => searchTenant(tree, m, seen));
}

/** True when `node` holds a condition on a tenant column, also behind a name that it uses. */
function hasTenantCondition(tree: Tree, node: ts.Node): boolean {
  const seen = new Set<ts.Node>();
  if (searchTenant(tree, node, seen)) return true;
  // Without a hit, the search read everything that each seen node reaches.
  for (const n of seen) tree.clean.add(n);
  return false;
}

function searchTenant(tree: Tree, node: ts.Node, seen: Set<ts.Node>): boolean {
  // An awaited value is data of an earlier statement, for example a row read in the tenant.
  if (seen.has(node) || tree.clean.has(node) || ts.isAwaitExpression(node)) return false;
  seen.add(node);
  if (isSql(node) && comparesTenant(templateText(node.template))) return true;
  if (ts.isCallExpression(node) && isTenantCall(tree, node, seen)) return true;
  if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword) {
    const member = memberOf(node.name.text, node);
    if (member !== undefined && searchTenant(tree, member, seen)) return true;
  }
  const isMemberName = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node;
  if (ts.isIdentifier(node) && !isMemberName && valuesOf(tree, node).some((v) => searchTenant(tree, v, seen))) return true;
  return ts.forEachChild(node, (child) => searchTenant(tree, child, seen) || undefined) ?? false;
}

interface Call {
  method: string;
  args: readonly ts.Expression[];
}

/** Each call of the method chain that holds `call`, first to last. */
function chainOf(call: ts.CallExpression): Call[] {
  let top: ts.CallExpression = call;
  while (ts.isPropertyAccessExpression(top.parent) && ts.isCallExpression(top.parent.parent) && top.parent.parent.expression === top.parent) top = top.parent.parent;
  const out: Call[] = [];
  for (let n: ts.Expression = top; ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression); n = n.expression.expression) {
    out.unshift({ method: n.expression.name.text, args: n.arguments });
  }
  return out;
}

/** The conditions of a chain: the argument of `where`, the ON of a join and the filter of `$count`. */
const conditionsOf = (chain: Call[]): ts.Expression[] =>
  chain.flatMap(({ method, args }) => (method === 'where' ? [...args] : JOINS.has(method) || method === '$count' ? args.slice(1) : []));

/** True when the raw SQL compares the tenant after its first WHERE or ON, itself or in a nested fragment. */
function sqlHasTenant(tree: Tree, node: ts.TaggedTemplateExpression): boolean {
  const text = templateText(node.template);
  const from = text.search(/\b(?:where|on)\b/i);
  if (from >= 0 && comparesTenant(text.slice(from))) return true;
  return ts.isTemplateExpression(node.template) && node.template.templateSpans.some((s) => hasTenantCondition(tree, s.expression));
}

/** True when the query, or a query around it in one statement, has a tenant condition. */
function filtered(tree: Tree, query: ts.Node): boolean {
  for (let n = query; !ts.isFunctionLike(n) && !ts.isStatement(n); n = n.parent) {
    if (isSql(n) && sqlHasTenant(tree, n)) return true;
    if (ts.isCallExpression(n) && conditionsOf(chainOf(n)).some((c) => hasTenantCondition(tree, c))) return true;
  }
  return false;
}

/** The kind and the tenant tables of a query that starts at `node`, or undefined for another node. */
function queryAt(tree: Tree, node: ts.Node): { kind: string; tables: string[] } | undefined {
  const query = (kind: string, nodes: Array<ts.Expression | undefined>): { kind: string; tables: string[] } | undefined => {
    const tables = [...new Set(nodes.map((n) => tableOf(tree, n)).filter((t) => t !== undefined))];
    return tables.length === 0 ? undefined : { kind, tables };
  };
  if (isSql(node) && ts.isTemplateExpression(node.template)) {
    const { head, templateSpans } = node.template;
    const before = [head.text, ...templateSpans.map((s) => s.literal.text)];
    return query('sql', templateSpans.filter((_, i) => /\b(?:from|join|update|using)\s+$/i.test(before[i] ?? '')).map((s) => s.expression));
  }
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined;
  const kind = TABLE_CALLS.get(node.expression.name.text);
  if (kind === undefined) return undefined;
  return query(kind, [node.arguments[0], ...chainOf(node).flatMap((c) => (JOINS.has(c.method) ? [c.args[0]] : []))]);
}

/** The module-level function or variable around a node, or `<Class>.<member>`. */
function ownerOf(node: ts.Node): string {
  let member = '';
  for (let n = node; !ts.isSourceFile(n); n = n.parent) {
    if (ts.isClassElement(n)) member = ts.isConstructorDeclaration(n) ? 'constructor' : (n.name?.getText() ?? 'static');
    if (ts.isVariableDeclaration(n) && ts.isVariableStatement(n.parent.parent) && ts.isSourceFile(n.parent.parent.parent)) return n.name.getText();
    if (!ts.isSourceFile(n.parent)) continue;
    if (ts.isClassLike(n)) return `${n.name?.text ?? 'default'}.${member}`;
    if (ts.isFunctionDeclaration(n)) return n.name?.text ?? 'default';
  }
  return '<module>';
}

/** One line per query without a tenant condition: `<path> <function> <kind> <table>[,<table>]`, sorted. */
export function unfilteredQueries(root: string): string[] {
  const tree = readTree(root);
  const out: string[] = [];
  for (const file of tree.files) {
    const visit = (node: ts.Node): void => {
      const query = queryAt(tree, node);
      if (query !== undefined && !filtered(tree, node)) out.push(`${file.fileName} ${ownerOf(node)} ${query.kind} ${query.tables.join(',')}`);
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return out.sort();
}

/** The lines of an allow list. A blank line and a `#` line are skipped. */
export function parseAllowList(text: string): string[] {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
  for (const line of lines) {
    if (!/^\S+ \S+ (?:select|count|update|delete|sql) \S+$/.test(line)) {
      throw new LaunchwrightError('repo.tenant_queries', `${ALLOW_LIST}: "${line}" is not "<path> <function> <kind> <tables>"`, { context: { line } });
    }
  }
  return lines;
}

/** The findings that no line lists, and the lines with no finding. Two equal queries need two lines. */
export function compareAllowList(found: string[], allowed: string[]): { unlisted: string[]; stale: string[] } {
  const stale = [...allowed];
  const unlisted = found.filter((f) => {
    const i = stale.indexOf(f);
    if (i >= 0) stale.splice(i, 1);
    return i < 0;
  });
  return { unlisted, stale };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const line of unfilteredQueries(fileURLToPath(new URL('../..', import.meta.url)))) console.log(line);
}
