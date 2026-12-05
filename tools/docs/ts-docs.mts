// Reads the doc comments and the exports of a TypeScript source file for the docs generator.
import ts from 'typescript';

export function isExported(node: ts.Node): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

export function jsdocText(node: ts.Node, source: ts.SourceFile): string[] {
  const ranges = ts.getLeadingCommentRanges(source.text, node.getFullStart()) ?? [];
  return ranges
    .map((range) => source.text.slice(range.pos, range.end))
    .filter((comment) => comment.startsWith('/**'))
    .map((comment) =>
      comment
        .replace(/^\/\*\*|\*\/$/g, '')
        .split('\n')
        .map((line) => line.replace(/^\s*\* ?/, ''))
        .join('\n')
        .trim(),
    );
}

const TOOL_DIRECTIVE = /^\s*(eslint|ts-|biome|prettier|@ts-)/;

function lineCommentBlock(node: ts.Node, source: ts.SourceFile): string {
  const ranges = ts.getLeadingCommentRanges(source.text, node.getFullStart()) ?? [];
  const lines = ranges
    .filter((range) => range.kind === ts.SyntaxKind.SingleLineCommentTrivia)
    .map((range) => source.text.slice(range.pos, range.end).replace(/^\/\/ ?/, ''));
  return lines.some((line) => TOOL_DIRECTIVE.test(line)) ? '' : lines.join('\n').trim();
}

function describes(text: string, skip: RegExp | null): boolean {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  return lines.length > 0 && !skip?.test(text) && !lines.every((line) => /^\s*- /.test(line));
}

// The first doc comment or line comment block above `node` that describes it, or ''.
export function nodeDoc(node: ts.Node, source: ts.SourceFile, skip: RegExp | null = null): string {
  return [...jsdocText(node, source), lineCommentBlock(node, source)].find((text) => describes(text, skip)) ?? '';
}

export function firstDocComment(source: ts.SourceFile, skip: RegExp | null = null, accept: (node: ts.Statement) => boolean = () => true): string {
  for (const statement of source.statements) {
    const doc = accept(statement) ? nodeDoc(statement, source, skip) : '';
    if (doc) return doc;
  }
  return '';
}
