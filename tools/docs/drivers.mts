// Reads the driver kinds of a module from its TS and Python contract files.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import ts from 'typescript';
import { type KindFacts, kindFacts, moduleFiles } from './driver-facts.mts';
import { type DriverEntry, driverEntries } from './driver-files.mts';
import { type ContractFacts, firstSentence, readPyContract } from './drivers-py.mts';
import type { ModuleSource } from './sources.mts';
import { firstDocComment, isExported, jsdocText } from './ts-docs.mts';

export interface Capability {
  name: string;
  meaning: string;
  ts: boolean;
  py: boolean;
}

export interface DriverKind {
  module: string;
  kind: string;
  summary: string;
  specVersion: string;
  interfaceName: string;
  interfaces: { ts: string; py: string };
  capabilities: Capability[];
  drivers: DriverEntry[];
  files: { tsContract: string | null; pyContract: string | null };
  facts: KindFacts;
}

const NO_FACTS: ContractFacts = { summary: '', specVersion: '', interfaceName: '', capabilities: [] };

const VERSION_COMMENT = /^The version of/;

function stringLiterals(type: ts.TypeNode): string[] {
  if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) return [type.literal.text];
  if (ts.isUnionTypeNode(type)) return type.types.flatMap(stringLiterals);
  return [];
}

function bulletMeanings(doc: string): Map<string, string> {
  const meanings = new Map<string, string>();
  let current: string | null = null;
  for (const line of doc.split('\n')) {
    const bullet = /^- `([^`]+)`:\s*(.*)$/.exec(line);
    if (bullet) {
      current = bullet[1] ?? '';
      meanings.set(current, (bullet[2] ?? '').trim());
    } else if (current && /^\s+\S/.test(line)) {
      meanings.set(current, `${meanings.get(current)} ${line.trim()}`);
    } else {
      current = null;
    }
  }
  return meanings;
}

function extendsDriver(node: ts.InterfaceDeclaration): boolean {
  return (node.heritageClauses ?? []).some((clause) => clause.types.some((t) => /Driver$/.test(t.expression.getText())));
}

function constArray(node: ts.VariableStatement): { name: string; values: string[] } | null {
  const decl = node.declarationList.declarations[0];
  const init = decl?.initializer && ts.isAsExpression(decl.initializer) ? decl.initializer.expression : decl?.initializer;
  if (!decl || !ts.isIdentifier(decl.name) || !init || !ts.isArrayLiteralExpression(init)) return null;
  return { name: decl.name.text, values: init.elements.filter(ts.isStringLiteralLike).map((e) => e.text) };
}

function aliasNames(type: ts.TypeNode, arrays: Map<string, string[]>): string[] {
  const literals = stringLiterals(type);
  if (literals.length > 0) return literals;
  if (ts.isIndexedAccessTypeNode(type) && ts.isParenthesizedTypeNode(type.objectType)) {
    const inner = type.objectType.type;
    if (ts.isTypeQueryNode(inner)) return arrays.get(inner.exprName.getText()) ?? [];
  }
  return [];
}

function arrayCapabilities(arrays: Map<string, string[]>, docs: Map<string, string>): ContractFacts['capabilities'] {
  const name = [...arrays.keys()].find((key) => key.endsWith('_CAPABILITIES'));
  if (name === undefined) return [];
  const meanings = bulletMeanings(docs.get(name) ?? '');
  return (arrays.get(name) ?? []).map((value) => ({ name: value, meaning: meanings.get(value) ?? '' }));
}

function readTsContract(file: string): ContractFacts {
  const text = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const facts: ContractFacts = { ...NO_FACTS, capabilities: [] };
  let interfaceDoc = '';
  const arrays = new Map<string, string[]>();
  const docs = new Map<string, string>();
  for (const node of source.statements) {
    if (!isExported(node) || !ts.isVariableStatement(node)) continue;
    const array = constArray(node);
    if (array) {
      arrays.set(array.name, array.values);
      docs.set(array.name, jsdocText(node, source).join('\n'));
    }
  }
  for (const node of source.statements) {
    if (!isExported(node)) continue;
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text.endsWith('_SPEC_VERSION') && decl.initializer && ts.isStringLiteralLike(decl.initializer)) {
          facts.specVersion = decl.initializer.text;
        }
      }
    } else if (ts.isInterfaceDeclaration(node) && extendsDriver(node)) {
      if (!facts.interfaceName || node.name.text.endsWith('Driver')) {
        facts.interfaceName = node.name.text;
        interfaceDoc = jsdocText(node, source).join('\n');
      }
    } else if (ts.isTypeAliasDeclaration(node) && node.name.text.endsWith('Capability')) {
      const meanings = bulletMeanings([...docs.values(), ...jsdocText(node, source)].join('\n'));
      facts.capabilities = aliasNames(node.type, arrays).map((name) => ({ name, meaning: meanings.get(name) ?? '' }));
    }
  }
  if (facts.capabilities.length === 0) facts.capabilities = arrayCapabilities(arrays, docs);
  facts.summary = firstSentence(interfaceDoc || firstDocComment(source, VERSION_COMMENT));
  return facts;
}

function mergeCapabilities(tsFacts: ContractFacts | null, pyFacts: ContractFacts | null): Capability[] {
  const merged = new Map<string, Capability>();
  for (const { name, meaning } of tsFacts?.capabilities ?? []) merged.set(name, { name, meaning, ts: true, py: false });
  for (const { name, meaning } of pyFacts?.capabilities ?? []) {
    const known = merged.get(name);
    if (known) known.py = true;
    else merged.set(name, { name, meaning, ts: false, py: true });
  }
  return [...merged.values()];
}

function normalizeKind(dirName: string): string {
  return dirName.replace(/_/g, '-');
}

function walkDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== '__pycache__' && entry.name !== 'node_modules')
    .flatMap((entry) => [join(dir, entry.name), ...walkDirs(join(dir, entry.name))]);
}

function contractDirs(srcRoot: string, contract: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const dir of walkDirs(srcRoot)) {
    if (basename(dirname(dir)) !== 'drivers' || !existsSync(join(dir, contract))) continue;
    found.set(normalizeKind(basename(dir)), dir);
  }
  return found;
}

function cachedReader(source: ModuleSource): (path: string) => string {
  const prefix = `modules/${source.name}/`;
  const cache = new Map<string, string>();
  return (path) => {
    const text = cache.get(path) ?? readFileSync(join(source.dir, path.slice(prefix.length)), 'utf8');
    cache.set(path, text);
    return text;
  };
}

export function driverKinds(source: ModuleSource): DriverKind[] {
  const tsDirs = contractDirs(join(source.dir, 'ts', 'src'), 'contract.mts');
  const pyDirs = contractDirs(join(source.dir, 'py', 'src'), 'contract.py');
  const kinds = [...new Set([...tsDirs.keys(), ...pyDirs.keys()])].sort();
  const files = kinds.length === 0 ? [] : moduleFiles(source.dir, `modules/${source.name}/`);
  const read = cachedReader(source);
  return kinds.map((kind) => {
    const tsDir = tsDirs.get(kind) ?? null;
    const pyDir = pyDirs.get(kind) ?? null;
    const tsContract = tsDir ? join(tsDir, 'contract.mts') : null;
    const pyContract = pyDir ? join(pyDir, 'contract.py') : null;
    const tsFacts = tsContract ? readTsContract(tsContract) : null;
    const pyFacts = pyContract ? readPyContract(pyContract) : null;
    const interfaces = { ts: tsFacts?.interfaceName ?? '', py: pyFacts?.interfaceName ?? '' };
    return {
      module: source.name,
      kind,
      summary: tsFacts?.summary || pyFacts?.summary || '',
      specVersion: tsFacts?.specVersion || pyFacts?.specVersion || '',
      interfaceName: tsFacts?.interfaceName || pyFacts?.interfaceName || '',
      interfaces,
      capabilities: mergeCapabilities(tsFacts, pyFacts),
      drivers: [...(tsDir ? driverEntries(tsDir, 'ts', kind) : []), ...(pyDir ? driverEntries(pyDir, 'py', kind) : [])],
      files: { tsContract, pyContract },
      facts: kindFacts(kind, interfaces, files, read),
    };
  });
}
