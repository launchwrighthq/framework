// Server code throws only `LaunchwrightError` (or a subclass), so a caller can read a code. A
// `throw new Error(...)`, `TypeError`, `RangeError` or `SyntaxError` in the TS source of a module
// fails, except in browser code (`react`, `solid`, `client`, `browser`, `ui` folders and `.tsx`
// files) and in `testing` helpers. Every `LaunchwrightError` code of `gpu` starts with `gpu.`.
//   node --import tsx tools/repo/error-types.mts      check the tree
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { sourceFiles } from './function-length.mts';

const BUILTIN = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError']);
const NOT_SERVER = new Set(['react', 'solid', 'client', 'browser', 'ui', 'testing']);
const GPU_CODE = /LaunchwrightError\(\s*['"`]([^'"`]+)['"`]/g;

export interface Finding {
  file: string;
  line: number;
  what: string;
}

/** True for TS source of a module that runs on a server. */
export function isServerSource(file: string): boolean {
  if (!/^modules\/[^/]+\/ts\/src\//.test(file) || file.endsWith('.tsx')) return false;
  return !file.split('/').slice(4, -1).some((dir) => NOT_SERVER.has(dir));
}

/** Each `throw new <builtin error>` of one source text. */
export function plainThrows(file: string, text: string): Finding[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out: Finding[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isThrowStatement(node) && ts.isNewExpression(node.expression) && ts.isIdentifier(node.expression.expression) && BUILTIN.has(node.expression.expression.text)) {
      out.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, what: `throws ${node.expression.expression.text}` });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** Each `LaunchwrightError` code of a `gpu` source text that does not start with `gpu.`. */
export function gpuCodes(file: string, text: string): Finding[] {
  return [...text.matchAll(GPU_CODE)]
    .filter((m) => !(m[1] as string).startsWith('gpu.'))
    .map((m) => ({ file, line: text.slice(0, m.index).split('\n').length, what: `code ${m[1]} without the gpu. prefix` }));
}

/** Every finding of the module source under `root`. */
export function errorTypeFindings(root: string): Finding[] {
  const { ts: tsFiles, py } = sourceFiles(root);
  const read = (file: string): string => readFileSync(join(root, file), 'utf8');
  const throws = tsFiles.filter(isServerSource).flatMap((file) => plainThrows(file, read(file)));
  const gpu = [...tsFiles, ...py].filter((file) => file.startsWith('modules/gpu/')).flatMap((file) => gpuCodes(file, read(file)));
  return [...throws, ...gpu];
}

export const formatFinding = (f: Finding): string => `${f.file}:${f.line} ${f.what}`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = errorTypeFindings(fileURLToPath(new URL('../..', import.meta.url)));
  for (const f of found) console.error(`${formatFinding(f)}; throw a LaunchwrightError with a code`);
  if (found.length > 0) process.exit(1);
  console.log('error-types: server code throws only LaunchwrightError, and every gpu code starts with gpu.');
}
