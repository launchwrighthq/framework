// The two `lw check` rules of one file that a server-rendered page imports. They read the syntax
// tree of the file and run no code.
import type * as TS from 'typescript';
import { type TypeScript, typescript } from './imports.mts';

export type SsrRule = 'ssr.module-state' | 'ssr.browser-global';

export interface SsrHit {
  line: number;
  rule: SsrRule;
  message: string;
}

/** The calls that make reactive or shared state. At module scope, every request shares it. */
const STATE_CALLS = new Set(['createSignal', 'createStore', 'createRoot', 'createResource']);
const SHARED_CLASSES = new Set(['Map', 'Set']);
/** The methods that change a `Map` or a `Set`. */
const MUTATORS = new Set(['add', 'set', 'delete', 'clear']);
const BROWSER_GLOBALS = new Set(['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'matchMedia', 'location']);
/** The calls whose function argument runs in the browser only, after mount. */
const BROWSER_CALLS = new Set(['onMount', 'onCleanup', 'createEffect', 'useEffect', 'useLayoutEffect', 'addEventListener', 'removeEventListener', 'useCallback', 'requestAnimationFrame']);
/** A component or a hook: a function that runs while the page renders. */
const RENDER_NAME = /^(?:[A-Z]|use[A-Z])/;
/** An event handler by name: a JSX `on*` prop, a Solid `on:` prop, or a `handle*` variable. */
const HANDLER_NAME = /^(?:on[A-Z:]|on:|handle[A-Z])/;

/** `module`: top-level code. `render`: a component body. `skip`: code that never runs on the server, or that the rules do not read. */
type Mode = 'module' | 'render' | 'skip';

/**
 * Each name that the file binds itself: imports, variables, parameters, functions and classes. Such
 * a name shadows the browser global of the same name, such as `location` of a router hook.
 */
function boundNames(ts: TypeScript, source: TS.SourceFile): Set<string> {
  const out = new Set<string>();
  const visit = (node: TS.Node): void => {
    const named = node as { name?: TS.Node };
    const binds = ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isImportSpecifier(node) || ts.isImportClause(node) || ts.isNamespaceImport(node) || ts.isBindingElement(node);
    if (binds && named.name !== undefined && ts.isIdentifier(named.name)) out.add(named.name.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** The name that a function gets from where it stands: its own name, the variable, the property or the JSX attribute. */
function functionName(ts: TypeScript, fn: TS.Node): string | undefined {
  const own = (fn as { name?: TS.Node }).name;
  if (own !== undefined && ts.isIdentifier(own)) return own.text;
  const parent = fn.parent;
  if ((ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent)) return parent.parent.name.getText();
  return undefined;
}

function isDefaultExport(ts: TypeScript, fn: TS.Node): boolean {
  if (ts.isExportAssignment(fn.parent)) return true;
  return ts.isFunctionDeclaration(fn) && (ts.getModifiers(fn) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
}

/** The name of the call that takes `fn` as an argument, such as `onMount` or `addEventListener`. */
function calleeOf(ts: TypeScript, fn: TS.Node): string | undefined {
  const call = fn.parent;
  if (!ts.isCallExpression(call) || !call.arguments.includes(fn as TS.Expression)) return undefined;
  if (ts.isIdentifier(call.expression)) return call.expression.text;
  return ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
}

/** The mode of the body of function `fn` that stands in code of mode `mode`. */
function bodyMode(ts: TypeScript, fn: TS.Node, mode: Mode): Mode {
  if (mode === 'skip') return 'skip';
  const name = functionName(ts, fn);
  if (mode === 'module') return isDefaultExport(ts, fn) || (name !== undefined && RENDER_NAME.test(name)) ? 'render' : 'skip';
  const callee = calleeOf(ts, fn);
  if (callee !== undefined && BROWSER_CALLS.has(callee)) return 'skip';
  return name !== undefined && HANDLER_NAME.test(name) ? 'skip' : 'render';
}

/** True when identifier `id` reads a value: not a property name, a key, a declared name, a type or a `typeof` operand. */
function isRead(ts: TypeScript, id: TS.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isJsxAttribute(p)) && p.name === id) return false;
  if (ts.isTypeOfExpression(p) || ts.isTypeReferenceNode(p) || ts.isTypeQueryNode(p) || ts.isQualifiedName(p)) return false;
  return !ts.isImportSpecifier(p) && !ts.isExportSpecifier(p);
}

function isFunctionLike(ts: TypeScript, node: TS.Node): boolean {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node) || ts.isConstructorDeclaration(node);
}

/** The state that a module-scope node makes, such as `createSignal` or `new Map`, or undefined. */
function stateOf(ts: TypeScript, node: TS.Node): string | undefined {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && STATE_CALLS.has(node.expression.text)) return node.expression.text;
  if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && SHARED_CLASSES.has(node.expression.text)) return `new ${node.expression.text}`;
  return undefined;
}

/** True when the file exports the module-scope variable `name`: on its statement, in an export list or as the default. */
function isExported(ts: TypeScript, source: TS.SourceFile, name: string, statement: TS.VariableStatement): boolean {
  if ((ts.getModifiers(statement) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return true;
  return source.statements.some((s) => {
    if (ts.isExportAssignment(s)) return ts.isIdentifier(s.expression) && s.expression.text === name;
    if (!ts.isExportDeclaration(s) || s.moduleSpecifier !== undefined || s.exportClause === undefined || !ts.isNamedExports(s.exportClause)) return false;
    return s.exportClause.elements.some((e) => (e.propertyName ?? e.name).text === name);
  });
}

/** True when the file calls `add`, `set`, `delete` or `clear` on the name `name`. */
function isMutated(ts: TypeScript, source: TS.SourceFile, name: string): boolean {
  const visit = (node: TS.Node): boolean => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { expression: target, name: method } = node.expression;
      if (ts.isIdentifier(target) && target.text === name && MUTATORS.has(method.text)) return true;
    }
    return ts.forEachChild(node, visit) === true;
  };
  return visit(source);
}

/**
 * True when `node` is a constant lookup: `const X = new Map([...])` or `new Set([...])` with an
 * array literal, where the file does not export `X` and calls no mutator on it. No request can
 * change it, so every request reads the same values.
 */
function isConstantLookup(ts: TypeScript, source: TS.SourceFile, node: TS.Node): boolean {
  if (!ts.isNewExpression(node) || node.arguments === undefined || node.arguments.length === 0) return false;
  if (!ts.isArrayLiteralExpression(node.arguments[0] as TS.Expression)) return false;
  const decl = node.parent;
  if (!ts.isVariableDeclaration(decl) || decl.initializer !== node || !ts.isIdentifier(decl.name)) return false;
  const list = decl.parent;
  if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0 || !ts.isVariableStatement(list.parent)) return false;
  return !isExported(ts, source, decl.name.text, list.parent) && !isMutated(ts, source, decl.name.text);
}

const STATE_FIX = 'every request of a server-rendered app shares it. Make it inside the component, or use requestState(key, init)';

/** The hits of the two rules in the text of one TS or TSX file. */
export function ssrHits(file: string, text: string): SsrHit[] {
  const ts = typescript();
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const bound = boundNames(ts, source);
  const hits = new Map<string, SsrHit>();
  const add = (node: TS.Node, rule: SsrRule, message: string): void => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    hits.set(`${line} ${rule} ${message}`, { line, rule, message });
  };
  const visit = (node: TS.Node, mode: Mode): void => {
    if (mode === 'skip') return;
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    if (isFunctionLike(ts, node)) {
      // A parameter default runs at call time, as the body does.
      const inner = bodyMode(ts, node, mode);
      ts.forEachChild(node, (child) => visit(child, child === (node as TS.FunctionLikeDeclaration).name ? mode : inner));
      return;
    }
    const state = mode === 'module' ? stateOf(ts, node) : undefined;
    if (state !== undefined && !isConstantLookup(ts, source, node)) add(node, 'ssr.module-state', `${state} at module scope: ${STATE_FIX}`);
    if (ts.isIdentifier(node) && BROWSER_GLOBALS.has(node.text) && !bound.has(node.text) && isRead(ts, node)) {
      const where = mode === 'module' ? 'at module scope' : 'in a component body';
      add(node, 'ssr.browser-global', `reads ${node.text} ${where}, which runs on the server. Read it in onMount, an effect or an event handler`);
    }
    ts.forEachChild(node, (child) => visit(child, mode));
  };
  ts.forEachChild(source, (child) => visit(child, 'module'));
  return [...hits.values()].sort((a, b) => a.line - b.line);
}
