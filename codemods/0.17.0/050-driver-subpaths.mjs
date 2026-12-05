// 0.17.0 moves the provider drivers with a heavy SDK out of the `.` export of their module, so a
// project that does not use them loads no SDK types. This codemod moves each named import and
// re-export of a moved name to its subpath, such as `AwsSsmDriver` to `@launchwrighthq/secrets/aws`.
// A statement that also names other exports splits in two. A namespace import that reads a moved
// name is reported for a manual edit. A config that names a driver needs no change. It is safe to
// run twice.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const MOVES = {
  '@launchwrighthq/secrets': { to: '@launchwrighthq/secrets/aws', names: new Set(['AwsSecretsManagerDriver', 'AwsSsmDriver']) },
  '@launchwrighthq/storage': { to: '@launchwrighthq/storage/s3', names: new Set(['S3StorageDriver', 's3ClientFor']) },
  '@launchwrighthq/queue': { to: '@launchwrighthq/queue/sqs', names: new Set(['SqsQueueDriver']) },
  '@launchwrighthq/llm': { to: '@launchwrighthq/llm/anthropic', names: new Set(['AnthropicChatDriver', 'buildAnthropicParams']) },
  '@launchwrighthq/ops': { to: '@launchwrighthq/ops/aws', names: new Set(['AwsStatusProbe', 'AwsCostSource', 'AwsOptions', 'CostExplorerLike']) },
};

const SOURCE = /\.(mts|cts|ts|tsx|mjs|cjs|js|jsx)$/;
const SKIP = new Set(['node_modules', 'dist', 'build', 'coverage']);
const ROOTS = Object.keys(MOVES)
  .map((m) => m.replace('/', '\\/'))
  .join('|');
const NAMED = new RegExp(`^([ \\t]*)(import|export)(\\s+type)?\\s*\\{([^}]*)\\}\\s*from\\s*(['"])(${ROOTS})\\5(;?)`, 'gm');
const NAMESPACE = new RegExp(`import\\s+\\*\\s+as\\s+(\\w+)\\s+from\\s+['"](${ROOTS})['"]`, 'g');

function sourceFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (SOURCE.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(path);
  }
  return out.sort();
}

/** The exported name of one specifier: `type X as Y` gives `X`. */
function nameOf(spec) {
  return spec
    .replace(/^type\s+/, '')
    .split(/\s+as\s+/)[0]
    .trim();
}

/** The text with each named statement of a moved name rewritten, and the count of statements. */
export function moveImports(text) {
  let count = 0;
  const next = text.replace(NAMED, (whole, indent, keyword, type, list, quote, from, semi) => {
    const move = MOVES[from];
    const specs = list
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '');
    const moved = specs.filter((s) => move.names.has(nameOf(s)));
    if (moved.length === 0) return whole;
    count += 1;
    const kept = specs.filter((s) => !move.names.has(nameOf(s)));
    const line = (names, path) => `${indent}${keyword}${type ?? ''} { ${names.join(', ')} } from ${quote}${path}${quote}${semi}`;
    return kept.length === 0 ? line(moved, move.to) : `${line(kept, from)}\n${line(moved, move.to)}`;
  });
  return { text: next, count };
}

/** The moved names that a namespace import of a module root reads, such as `secrets.AwsSsmDriver`. */
function namespaceReads(text) {
  const out = [];
  for (const m of text.matchAll(NAMESPACE)) {
    for (const name of MOVES[m[2]].names) if (text.includes(`${m[1]}.${name}`)) out.push({ read: `${m[1]}.${name}`, to: MOVES[m[2]].to });
  }
  return out;
}

/** @param {{ root: string, from: string, to: string, out: (line: string) => void }} ctx */
export default async function driverSubpaths(ctx) {
  const say = (line) => ctx.out(`0.17.0 driver subpaths: ${line}`);
  for (const file of sourceFiles(ctx.root)) {
    const text = readFileSync(file, 'utf8');
    if (!Object.keys(MOVES).some((m) => text.includes(m))) continue;
    const rel = relative(ctx.root, file);
    const { text: next, count } = moveImports(text);
    if (count > 0) {
      writeFileSync(file, next);
      say(`moved the driver names of ${count} statement${count === 1 ? '' : 's'} in ${rel}`);
    }
    for (const { read, to } of namespaceReads(next)) say(`${rel} reads ${read}: import it from ${to} by hand`);
  }
}
