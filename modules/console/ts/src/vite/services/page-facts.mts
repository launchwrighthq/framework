// The facts of a page file at build time. `<page file>?lw-facts` is the page file with only its
// `meta` export and the statements that `meta` needs, so the sidebar and the route table read the
// facts and no component, chart or stylesheet of the page comes with them.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { type ESTree, parseSync } from 'vite';

/** The query that asks for the facts of a page file. */
export const FACTS_QUERY = '?lw-facts';

export const isFactsId = (id: string): boolean => id.endsWith(FACTS_QUERY);

type Statement = ESTree.Program['body'][number];

/** Calls `visit` for each node under `value`, parents first. */
export function walkNodes(value: unknown, visit: (node: ESTree.Node) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) walkNodes(item, visit);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  if (typeof (value as { type?: unknown }).type === 'string') visit(value as ESTree.Node);
  for (const child of Object.values(value)) walkNodes(child, visit);
}

/** The names of every identifier under `value`. It takes a property name too, so it can keep a statement more than `meta` needs. */
function identifiers(value: unknown): Set<string> {
  const names = new Set<string>();
  walkNodes(value, (node) => {
    if (node.type === 'Identifier') names.add(node.name);
  });
  return names;
}

/** The names that a top-level statement declares. */
function declaredBy(statement: Statement): Set<string> {
  if (statement.type === 'ImportDeclaration') return new Set(statement.specifiers.map((s) => s.local.name));
  const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
  if (declaration?.type === 'VariableDeclaration') return identifiers(declaration.declarations.map((d) => d.id));
  if (declaration?.type === 'FunctionDeclaration' || declaration?.type === 'ClassDeclaration') return identifiers(declaration.id);
  return new Set();
}

const exportedName = (name: ESTree.ModuleExportName): string => (name.type === 'Literal' ? String(name.value) : name.name);

/** True for the statement that exports `name`. */
function exportsName(statement: Statement, name: string): boolean {
  if (statement.type === 'ExportDefaultDeclaration') return name === 'default';
  if (statement.type !== 'ExportNamedDeclaration') return false;
  if (statement.declaration !== null) return declaredBy(statement).has(name);
  return statement.specifiers.some((s) => exportedName(s.exported) === name);
}

/**
 * The code of the facts of `file` from its JavaScript `code`: the `meta` export, and each import
 * and declaration that it reaches. A bare import such as `import './notes.css'` is left out.
 * Throws `console.pages.file` when the file exports no `meta` or no default component.
 */
export function pageFactsCode(code: string, file: string): string {
  const { program, errors } = parseSync(file, code, { lang: 'js', sourceType: 'module' });
  if (errors[0] !== undefined) throw new LaunchwrightError('console.pages.file', `Console page file ${file} does not parse: ${errors[0].message}`, { context: { file } });
  const refuse = (what: string): LaunchwrightError => new LaunchwrightError('console.pages.file', `Console page file ${file} has no ${what}.`, { context: { file } });
  const meta = program.body.find((s) => exportsName(s, 'meta'));
  if (meta === undefined) throw refuse('"export const meta = consolePage(...)"');
  if (!program.body.some((s) => exportsName(s, 'default'))) throw refuse('default export component');
  const kept = new Set<Statement>([meta]);
  // A Set gives the statements that the loop adds, so each kept statement adds what it reaches.
  for (const statement of kept) {
    const names = identifiers(statement);
    for (const other of program.body) if (!kept.has(other) && [...declaredBy(other)].some((name) => names.has(name))) kept.add(other);
  }
  return `${program.body
    .filter((s) => kept.has(s))
    .map((s) => code.slice(s.start, s.end))
    .join('\n')}\n`;
}
