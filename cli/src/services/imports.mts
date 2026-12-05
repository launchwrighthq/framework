// The import readers of `lw check` and `lw module check`: one reader per language. They read
// source text and run no code.
import { createRequire } from 'node:module';

export type TypeScript = typeof import('typescript');

let loaded: TypeScript | undefined;

/** The TypeScript compiler, loaded on the first call so that other commands do not pay for it. */
export function typescript(): TypeScript {
  loaded ??= createRequire(import.meta.url)('typescript') as TypeScript;
  return loaded;
}

const MAY_IMPORT = /\b(?:import|require|from)\b/;

/**
 * The module specifiers of one TS or JS file: static `import`, `export ... from`, `import()` and
 * `require()` with a string. A specifier inside a string or a comment does not count.
 */
export function tsImports(file: string, text: string): string[] {
  if (!MAY_IMPORT.test(text)) return [];
  const ts = typescript();
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : undefined);
  const out: string[] = [];
  const visit = (node: import('typescript').Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      out.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const first = node.arguments[0] as import('typescript').Expression;
      const callee = node.expression;
      const isLoader = callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require');
      if (isLoader && ts.isStringLiteralLike(first)) out.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

export interface PyImport {
  /** The dotted module path as written, without the leading dots. Empty for `from . import x`. */
  module: string;
  /** 0 for an absolute import, 1 for `from .`, 2 for `from ..`. */
  level: number;
  /** The names after `import` of a `from` statement, without `as` aliases. Empty for `import a.b`. */
  names: string[];
}

/**
 * The logical lines of Python source: comments removed, each string replaced by `""`, and lines
 * joined inside brackets and after a backslash. A `;` at depth 0 ends a statement too.
 */
function logicalLines(text: string): string[] {
  const lines: string[] = [];
  let line = '';
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    if (c === '#') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (c === '"' || c === "'") {
      i = skipString(text, i);
      line += '""';
    } else if (c === '\\' && text[i + 1] === '\n') {
      line += ' ';
      i += 2;
    } else if ((c === '\n' || c === ';') && depth === 0) {
      lines.push(line);
      line = '';
      i += 1;
    } else {
      if ('([{'.includes(c)) depth += 1;
      else if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
      line += c === '\n' ? ' ' : c;
      i += 1;
    }
  }
  lines.push(line);
  return lines.map((l) => l.trim()).filter((l) => l !== '');
}

/** The index after the string literal that opens at `start`, triple quotes included. */
function skipString(text: string, start: number): number {
  const quote = text[start] as string;
  const triple = text.startsWith(quote.repeat(3), start);
  const close = triple ? quote.repeat(3) : quote;
  let i = start + close.length;
  while (i < text.length) {
    if (text[i] === '\\') i += 2;
    else if (text.startsWith(close, i)) return i + close.length;
    else if (!triple && text[i] === '\n') return i;
    else i += 1;
  }
  return i;
}

const DOTTED = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;
const FROM = /^from\s+(\.*)\s*([\w.]*)\s+import\s+(.+)$/;

function withoutAlias(part: string): string {
  return part.trim().split(/\s+as\s+/)[0]?.trim() ?? '';
}

/** The imports of one Python file: `import a.b` and `from a.b import c`, absolute and relative. */
export function pyImports(text: string): PyImport[] {
  const out: PyImport[] = [];
  for (const line of logicalLines(text)) {
    if (/^import\s/.test(line)) {
      for (const part of line.slice('import'.length).split(',')) {
        const module = withoutAlias(part);
        if (DOTTED.test(module)) out.push({ module, level: 0, names: [] });
      }
      continue;
    }
    const from = FROM.exec(line);
    if (from === null) continue;
    const level = (from[1] as string).length;
    const module = from[2] as string;
    if ((level === 0 && !DOTTED.test(module)) || (module !== '' && !DOTTED.test(module))) continue;
    const names = (from[3] as string).replace(/[()]/g, ' ').split(',').map(withoutAlias).filter((n) => n !== '');
    out.push({ module, level, names });
  }
  return out;
}
