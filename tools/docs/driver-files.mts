// Reads the name and the summary of each driver file of a kind.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, parse } from 'node:path';
import ts from 'typescript';
import { firstSentence, pyDocstring } from './drivers-py.mts';
import { firstDocComment, isExported, nodeDoc } from './ts-docs.mts';

export interface DriverEntry {
  name: string;
  language: 'ts' | 'py';
  summary: string;
}

const dashed = (text: string): string => text.replace(/_/g, '-');

// The doc of a config object, a constant or a type describes that value, not the driver.
function describesFile(node: ts.Statement): boolean {
  return !ts.isVariableStatement(node) && !ts.isInterfaceDeclaration(node) && !ts.isTypeAliasDeclaration(node) && !ts.isEnumDeclaration(node);
}

// A base class that takes the kind as its first argument (the edge fakes) gives no driver name.
function superName(node: ts.ClassDeclaration, kind: string): string | null {
  const body = node.members.find(ts.isConstructorDeclaration)?.body;
  for (const statement of body?.statements ?? []) {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue;
    if (statement.expression.expression.kind !== ts.SyntaxKind.SuperKeyword) continue;
    const first = statement.expression.arguments[0];
    return first && ts.isStringLiteralLike(first) && dashed(first.text) !== kind ? first.text : null;
  }
  return null;
}

function tsEntry(file: string, kind: string): DriverEntry | null {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const fileDoc = () => firstDocComment(source, null, describesFile);
  const entry = (name: string, doc: string): DriverEntry => ({ name, language: 'ts', summary: firstSentence(doc || fileDoc()) });
  const classes = source.statements.filter(ts.isClassDeclaration).filter((node) => (node.heritageClauses ?? []).length > 0);
  for (const node of classes) {
    const name = superName(node, kind);
    if (name !== null) return entry(name, nodeDoc(node, source));
  }
  const factory = source.statements.find((node) => ts.isFunctionDeclaration(node) && isExported(node) && /^create[A-Z]/.test(node.name?.text ?? ''));
  const described = factory ?? classes.find(isExported);
  if (described !== undefined) return entry(dashed(parse(file).name), nodeDoc(described, source));
  return classes.length > 0 ? entry(dashed(parse(file).name), '') : null;
}

interface PyClass {
  bases: string;
  body: string;
}

function pyClasses(text: string): PyClass[] {
  return [...text.matchAll(/^class \w+\(([^)]*)\):[^\n]*\n/gm)].map((match) => {
    const rest = text.slice((match.index ?? 0) + match[0].length);
    const end = rest.search(/^\S/m);
    return { bases: match[1] ?? '', body: end < 0 ? rest : rest.slice(0, end) };
  });
}

function pyClassDoc(body: string): string {
  return (/^\s*[rR]?"""([\s\S]*?)"""/.exec(body)?.[1] ?? '').replace(/``/g, '`');
}

function pyEntry(file: string, kind: string): DriverEntry | null {
  const text = readFileSync(file, 'utf8');
  const entry = (name: string, doc: string): DriverEntry => ({ name, language: 'py', summary: firstSentence(pyDocstring(text) || doc) });
  const drivers = pyClasses(text).filter((c) => /\bBaseDriver\b/.test(c.bases) || c.body.includes('super().__init__('));
  for (const driver of drivers) {
    const name = /super\(\)\.__init__\(\s*(["'])([^"']+)\1/.exec(driver.body)?.[2];
    if (name !== undefined && dashed(name) !== kind) return entry(name, pyClassDoc(driver.body));
  }
  const first = drivers[0];
  return first === undefined ? null : entry(dashed(parse(file).name), pyClassDoc(first.body));
}

function driverFiles(dir: string, extension: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(extension) && parse(file).name !== 'contract' && file !== '__init__.py')
    .sort();
}

export function driverEntries(dir: string, language: 'ts' | 'py', kind: string): DriverEntry[] {
  const read = language === 'ts' ? tsEntry : pyEntry;
  return driverFiles(dir, language === 'ts' ? '.mts' : '.py').flatMap((file) => read(join(dir, file), kind) ?? []);
}
