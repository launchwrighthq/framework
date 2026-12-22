// 0.41.0 moves `WidgetBoard` out of the root of the console kit, so a bundle that draws no dashboard
// loads no grid layout code. This codemod moves each named import and re-export of it to
// `@launchwrighthq/console/react/board`. A statement that also names other exports splits in two.
// A namespace import that reads it is reported for a manual edit. It is safe to run twice.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const NAME = 'WidgetBoard';
const FROM = '@launchwrighthq/console/react';
const TO = `${FROM}/board`;
const SOURCE = /\.(mts|cts|ts|tsx|mjs|cjs|js|jsx)$/;
const SKIP = new Set(['node_modules', 'dist', 'coverage']);
const NAMED = new RegExp(`^([ \\t]*)(import|export)(\\s+type)?\\s*\\{([^}]*)\\}\\s*from\\s*(['"])${FROM}\\5(;?)`, 'gm');
const NAMESPACE = new RegExp(`import\\s+\\*\\s+as\\s+(\\w+)\\s+from\\s+['"]${FROM}['"]`, 'g');

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !SKIP.has(entry.name) && !entry.name.startsWith('.'))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return SOURCE.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
    })
    .sort();
}

const isBoard = (spec) => spec.replace(/^type\s+/, '').split(/\s+as\s+/)[0] === NAME;

/** @param {{ root: string, from: string, to: string, out: (line: string) => void }} ctx */
export default async function boardSubpath(ctx) {
  for (const file of sourceFiles(ctx.root)) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes(NAME)) continue;
    const next = text.replace(NAMED, (whole, indent, keyword, type, list, quote, semi) => {
      const specs = list
        .split(',')
        .map((spec) => spec.trim())
        .filter((spec) => spec !== '');
      const board = specs.filter(isBoard);
      if (board.length === 0) return whole;
      const rest = specs.filter((spec) => !isBoard(spec));
      const line = (names, path) => `${indent}${keyword}${type ?? ''} { ${names.join(', ')} } from ${quote}${path}${quote}${semi}`;
      return [...(rest.length > 0 ? [line(rest, FROM)] : []), line(board, TO)].join('\n');
    });
    const rel = relative(ctx.root, file);
    if (next !== text) {
      writeFileSync(file, next);
      ctx.out(`0.41.0 board subpath: moved ${NAME} in ${rel}`);
    }
    for (const [, kit] of next.matchAll(NAMESPACE)) {
      if (new RegExp(`\\b${kit}\\.${NAME}\\b`).test(next)) ctx.out(`0.41.0 board subpath: ${rel} reads ${kit}.${NAME}: import it from ${TO} by hand`);
    }
  }
}
