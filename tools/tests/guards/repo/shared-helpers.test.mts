// Each shared helper has one definition, in the kernel or in its HOME file. A function outside
// modules/kernel with a listed name, or module source that inlines the body of messageOf or
// message_of (also as `(err as Error).message`), fails here. A copy that only shares a name gets a
// name that says what it does. EXEMPT lists the public delegates that keep a listed name.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const TS_NAMES = [
  'messageOf', 'optionalPeer', 'escapeHtml', 'camel', 'pascal', 'snake', 'kebab', 'compareVersions', 'shq',
  'readTextOrNull', 'readTextOrNullSync', 'readJsonOrNull', 'readTomlOrNull', 'pathKind', 'pathKindSync', 'sha256', 'hashFile', 'looksSecret',
  'retryAfterMs', 'safeUrl', 'parseCommandArgs', 'safeEqual', 'hmacHex', 'hmacBase64', 'parseSignatureHeader', 'checkTimestamp',
  'sigv4', 'amzDate', 'signingKey', 'keyWords', 'keyMatcher', 'redactValue', 'runCommand', 'tsType', 'errorCode', 'childLines', 'importSource',
  'encodeCursor', 'decodeCursor', 'deleteInChunks', 'runInChunks',
];
const TS_CLASSES = ['UsageError'];
const TS_TYPES = ['Paged'];
/** The one file outside modules/kernel that holds a shared name. */
const HOME: Record<string, string> = {
  Paged: 'modules/db/ts/src/services/page.mts',
  encodeCursor: 'modules/db/ts/src/services/page.mts',
  decodeCursor: 'modules/db/ts/src/services/page.mts',
  deleteInChunks: 'modules/db/ts/src/services/chunked-delete.mts',
  runInChunks: 'modules/db/ts/src/services/chunked-delete.mts',
};
const PY_NAMES = [
  'message_of', 'optional_import', '_optional', 'escape_html', 'hash_file', 'uuid7', 'uuidv7', 'safe_equal',
  'provider_request', 'provider_request_async', 'retry_after_ms', 'safe_url', 'status_suffix', 'hmac_hex', 'hmac_base64',
  'parse_signature_header', 'check_timestamp', '_check_timestamp',
];

const alt = (names: string[]): string => names.join('|');
const TS_FUNCTION = new RegExp(`(?:^|[^\\w$.])function\\s*\\*?\\s*(${alt(TS_NAMES)})\\s*[<(]`, 'gm');
const TS_ARROW = new RegExp(`\\b(?:const|let|var)\\s+(${alt(TS_NAMES)})\\s*(?::(?:[^=]|=>)*)?=(?!>)\\s*(?:async\\b\\s*)?(?:function\\b|\\(|<|[A-Za-z_$][\\w$]*\\s*=>)`, 'gm');
const TS_CLASS = new RegExp(`\\bclass\\s+(${alt(TS_CLASSES)})\\b`, 'gm');
const TS_TYPE = new RegExp(`\\b(?:interface|type)\\s+(${alt(TS_TYPES)})\\b(?=\\s*[<={])`, 'gm');
const PY_DEF = new RegExp(`^[ \\t]*(?:async\\s+)?def\\s+(${alt(PY_NAMES)})\\s*\\(`, 'gm');
/** The bodies of messageOf and message_of. */
const TS_BODY = /instanceof\s+Error\s*\?\s*([\w$]+(?:\.[\w$]+)*)\.message\s*:\s*String\(\s*\1\s*\)/g;
/** The cast form of the same read: `(err as Error).message`. */
const TS_CAST = /\(\s*[\w$.]+\s+as\s+Error\s*\)\.message/g;
const PY_BODY = /str\((\w+)\)\s+or\s+type\(\1\)\.__name__/g;

/** One allowed definition: the file, the name or `body`, how many, and why. */
interface Exemption {
  file: string;
  name: string;
  count: number;
  reason: string;
}

const EXEMPT: Exemption[] = [
  { file: 'modules/api/ts/src/services/python-client.mts', name: 'snake', count: 1, reason: 'public export; calls the kernel snake and adds _ after a Python keyword' },
  { file: 'modules/api/ts/src/services/openapi-import.mts', name: 'pascal', count: 1, reason: 'public export; calls the kernel pascal and puts Api before a leading digit' },
  { file: 'modules/notify/ts/src/services/http.mts', name: 'retryAfterMs', count: 1, reason: 'public export; reads the header from Headers and calls the kernel retryAfterMs' },
  { file: 'modules/weights/py/src/launchwright/weights/services/lock.py', name: 'hash_file', count: 1, reason: 'public function of weights; calls the kernel hash_file' },
  { file: 'modules/console/ts/src/react/services/client.mts', name: 'body', count: 1, reason: 'the console browser bundle may not load kernel code (bundle-guard test)' },
];

/** The folders that the scan skips anywhere in the tree. */
const SKIP = new Set(['node_modules', '__pycache__', 'dist', '.venv', '.lw']);
const SOURCE = /\.(?:mts|ts|tsx|mjs|py)$/;

/** The source files under `root`, as paths relative to `root`, without modules/kernel and tools/fixtures. */
function sources(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const path = join(d, e.name);
      const rel = relative(root, path);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && rel !== join('modules', 'kernel') && rel !== join('tools', 'fixtures')) walk(path);
      } else if (SOURCE.test(e.name)) out.push(rel);
    }
  };
  for (const top of ['modules', 'cli', 'themes', 'tools']) if (existsSync(join(root, top))) walk(join(root, top));
  return out.sort();
}

/** True for module and CLI source, where an inline messageOf body counts as a copy. */
const isSource = (file: string): boolean => /^modules\/[^/]+\/(?:ts|py)\/src\//.test(file) || file.startsWith('cli/src/');

interface Copy {
  file: string;
  line: number;
  name: string;
}

function matches(text: string, pattern: RegExp, name: (m: RegExpMatchArray) => string): { line: number; name: string }[] {
  // A match can start with the newline before `function`, so the line is the line of the match end.
  return [...text.matchAll(pattern)].map((m) => ({ line: text.slice(0, m.index + m[0].length).split('\n').length, name: name(m) }));
}

/** Every definition of a shared name and every inline body of messageOf or message_of under `root`. */
function sharedHelperCopies(root: string): Copy[] {
  const out: Copy[] = [];
  for (const file of sources(root)) {
    const text = readFileSync(join(root, file), 'utf8');
    const found = file.endsWith('.py')
      ? [...matches(text, PY_DEF, (m) => m[1] ?? ''), ...(isSource(file) ? matches(text, PY_BODY, () => 'body') : [])]
      : [
          ...[TS_FUNCTION, TS_ARROW, TS_CLASS, TS_TYPE].flatMap((p) => matches(text, p, (m) => m[1] ?? '')).filter((f) => HOME[f.name] !== file),
          ...(isSource(file) ? [...matches(text, TS_BODY, () => 'body'), ...matches(text, TS_CAST, () => 'body')] : []),
        ];
    out.push(...found.sort((a, b) => a.line - b.line).map((f) => ({ file, ...f })));
  }
  return out;
}

/** The copies that no exemption covers, as `<file>:<line> <name>` lines. */
function unexempted(copies: Copy[]): string[] {
  const left = new Map(EXEMPT.map((e) => [`${e.file} ${e.name}`, e.count]));
  const out: string[] = [];
  for (const c of copies) {
    const key = `${c.file} ${c.name}`;
    const allowed = left.get(key) ?? 0;
    if (allowed > 0) left.set(key, allowed - 1);
    else out.push(`${c.file}:${c.line} ${c.name === 'body' ? 'inlines the messageOf body; import messageOf from the kernel' : `defines ${c.name}; import it from the kernel`}`);
  }
  return out;
}

describe('shared helpers', () => {
  it('has no copy of a kernel helper outside modules/kernel', () => {
    expect(unexempted(sharedHelperCopies(ROOT))).toEqual([]);
  });

  it('lists no exemption that the tree does not use', () => {
    const copies = sharedHelperCopies(ROOT);
    const unused = EXEMPT.filter((e) => copies.filter((c) => c.file === e.file && c.name === e.name).length !== e.count);
    expect(unused.map((e) => `${e.file} ${e.name} x${e.count}`)).toEqual([]);
  });

  it('finds each planted copy of the fixture tree and nothing in its kernel or tests', () => {
    const root = join(ROOT, 'tools', 'fixtures', 'shared-helpers', 'planted');
    const found = sharedHelperCopies(root).map((c) => `${c.file}:${c.line} ${c.name}`);
    expect(found).toEqual([
      'cli/src/run.mts:4 body',
      'modules/demo/py/src/launchwright/demo/copy.py:4 message_of',
      'modules/demo/py/src/launchwright/demo/copy.py:9 body',
      'modules/demo/py/src/launchwright/demo/copy.py:12 _check_timestamp',
      'modules/demo/ts/src/services/copy.mts:4 messageOf',
      'modules/demo/ts/src/services/copy.mts:8 kebab',
      'modules/demo/ts/src/services/copy.mts:10 compareVersions',
      'modules/demo/ts/src/services/copy.mts:12 UsageError',
      'modules/demo/ts/src/services/copy.mts:15 body',
      'modules/demo/ts/src/services/copy.mts:19 body',
      'modules/demo/ts/src/services/copy.mts:22 Paged',
      'modules/demo/ts/src/services/copy.mts:27 sigv4',
    ]);
  });
});
