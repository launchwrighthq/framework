// The env-file layout check, rules L1 to L7. On the same input it gives the same findings, with
// the same messages, as the reference script `fixtures/env-layout/check_env_layout.py`.
// A finding names a key, a line number or a header title of a committed `.example` file. It never
// holds a value, so the check is safe on a live file.
import type { Stats } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export type LayoutRule = 'L1' | 'L2' | 'L3' | 'L4' | 'L5' | 'L6' | 'L7';

export interface LayoutFinding {
  line: number;
  key?: string;
  rule: LayoutRule;
  message: string;
}

export interface FileFinding extends LayoutFinding {
  path: string;
}

const MASTER = '.env.example';
// Python's whitespace set (str.isspace, and \s in a str pattern). JS \s differs, for example at U+FEFF.
const PY_WS = '\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;
const RULE_CHARS = /[─═=]|-{2,}/;
const INLINE_COMMENT = new RegExp(`[${PY_WS}]#`);
const EDGE_WS = new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, 'g');
const WS_RUN = new RegExp(`[${PY_WS}]+`);
// These live files take their own `.example` as master even when the root master holds a key of theirs.
const ALWAYS_PAIRED = new Set(['.env.ci', '.env.seed', '.env.exp']);
// A backup, and the sha256 marker an env-push tool writes beside a live file. Neither is an env file.
const NOT_ENV_SUFFIXES = ['.bak', '.pushed'];
// `lw env push` and `lw env pull` name their digest file `<env file>.pushed-<marker>`.
const PUSH_DIGEST = '.pushed-';

/** Python `str.strip()`. */
const strip = (text: string): string => text.replace(EDGE_WS, '');
/** Python `str.split()` with no argument. */
const words = (text: string): string[] => {
  const stripped = strip(text);
  return stripped === '' ? [] : stripped.split(WS_RUN);
};
/** Python `str` order: by code point, not by UTF-16 unit. */
function byCodePoint(a: string, b: string): number {
  const left = Array.from(a, (char) => char.codePointAt(0)!);
  const right = Array.from(b, (char) => char.codePointAt(0)!);
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    if (left[index] !== right[index]) return left[index]! - right[index]!;
  }
  return left.length - right.length;
}
/** Like Python `os.stat`, but undefined where `os.path.isfile` and `isdir` answer False for a missing path. */
async function statIfExists(path: string): Promise<Stats | undefined> {
  try {
    return await stat(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') return undefined;
    throw new LaunchwrightError('env.layout.read', `lw env check: cannot read ${path}`, { cause: error, context: { path } });
  }
}
/** Python `os.path.join(directory, name)` for a plain name. */
const joinPath = (directory: string, name: string): string =>
  directory === '' || directory.endsWith('/') ? `${directory}${name}` : `${directory}/${name}`;

interface Block {
  header: string | undefined; // the full header line, or undefined when the block opens with another line
  headerLine: number;
  keys: Array<[string, number]>;
}

/** Why a header line breaks L1, or undefined when it does not. */
export function titleProblem(line: string): string | undefined {
  if (!line.startsWith('# ')) return 'a header is `# ` then a title';
  const title = line.slice(2);
  if (strip(title) === '') return 'the header title is empty';
  if (title !== strip(title) || title.includes('  ')) return 'the header title has extra spaces';
  if (RULE_CHARS.test(title) || words(title).includes('-')) return 'the header title has rule characters';
  if (title.endsWith(':')) return 'the header title ends in a colon';
  const count = words(title).length;
  if (count < 1 || count > 3) return 'the header title is not 1 to 3 words';
  return undefined;
}

/** The lines without their newlines, and whether the text ends in one. Line ends as Python's text mode reads them. */
function splitLines(raw: string): { lines: string[]; endsInNewline: boolean } {
  const text = raw.replace(/\r\n?/g, '\n');
  if (text === '') return { lines: [], endsInNewline: true };
  const endsInNewline = text.endsWith('\n');
  const lines = text.split('\n');
  return { lines: endsInNewline ? lines.slice(0, -1) : lines, endsInNewline };
}

class FileCheck {
  readonly lines: string[];
  readonly endsInNewline: boolean;
  readonly findings: FileFinding[] = [];
  readonly blocks: Block[] = [];
  /** The comment lines of a file that is not a master: the line number, and whether a key line follows in the block. */
  readonly comments: Array<[number, boolean]> = [];

  constructor(
    readonly path: string,
    text: string,
    readonly master: boolean,
    readonly isPublic: boolean, // only a committed example may have its text printed
  ) {
    ({ lines: this.lines, endsInNewline: this.endsInNewline } = splitLines(text));
  }

  add(line: number, rule: LayoutRule, message: string, key?: string): void {
    this.findings.push(key === undefined ? { path: this.path, line, rule, message } : { path: this.path, line, key, rule, message });
  }

  nameHeader(block: Block): string {
    return this.isPublic && block.header ? `'${block.header.slice(2)}'` : `on line ${block.headerLine}`;
  }

  run(): this {
    if (this.lines.length === 0) return this;
    this.checkBlankLines();
    const bodyStart = this.master ? this.checkTopBlock() : 0;
    this.parseBlocks(bodyStart);
    return this;
  }

  checkBlankLines(): void {
    const { lines } = this;
    if (!this.endsInNewline) this.add(lines.length, 'L2', 'the file does not end in a newline');
    if (lines[0] === '') this.add(1, 'L2', 'the file starts with an empty line');
    lines.forEach((line, index) => {
      const before = index === 0 ? 'x' : lines[index - 1];
      if (line === '' && before === '') this.add(index + 1, 'L2', 'more than one empty line between blocks');
      else if (line !== '' && strip(line) === '') this.add(index + 1, 'L2', 'a blank line holds whitespace');
    });
    if (lines.at(-1) === '' && lines.length > 1) this.add(lines.length, 'L2', 'the file ends in an empty line');
  }

  /** Checks L5 and returns the index of the first line after the top block's empty line. */
  checkTopBlock(): number {
    const { lines } = this;
    if (!lines[0]!.startsWith('#')) {
      this.add(1, 'L5', 'the master does not open with a generated `#` block');
      return 0;
    }
    const end = lines.indexOf('');
    if (end === -1) {
      this.add(lines.length, 'L5', 'no empty line follows the generated top block');
      return lines.length;
    }
    for (let index = 0; index < end; index++) {
      if (!lines[index]!.startsWith('#')) {
        this.add(index + 1, 'L5', 'the generated top block holds a line that is not a comment');
        break;
      }
    }
    return end + 1;
  }

  parseBlocks(start: number): void {
    let index = start;
    while (index < this.lines.length) {
      if (this.lines[index] === '') {
        index += 1;
        continue;
      }
      let end = index;
      while (end < this.lines.length && this.lines[end] !== '') end += 1;
      this.parseBlock(index, end, this.blocks.length > 0 || index > start);
      index = end;
    }
  }

  parseBlock(start: number, end: number, afterGap: boolean): void {
    const first = this.lines[start]!;
    let block: Block;
    let restStart: number;
    if (first.startsWith('#')) {
      block = { header: first, headerLine: start + 1, keys: [] };
      const problem = titleProblem(first);
      if (problem) this.add(start + 1, 'L1', problem);
      restStart = start + 1;
    } else {
      block = { header: undefined, headerLine: start + 1, keys: [] };
      if (afterGap) this.add(start, 'L2', 'an empty line inside a block: the next line is not a header');
      else this.add(start + 1, 'L1', 'the block has no header');
      restStart = start;
    }
    for (let index = restStart; index < end; index++) this.classify(block, index, end);
    if (block.keys.length === 0) this.add(block.headerLine, 'L3', `the block ${this.nameHeader(block)} has no key line`);
    this.blocks.push(block);
  }

  classify(block: Block, index: number, end: number): void {
    const line = this.lines[index]!;
    const number = index + 1;
    const match = KEY_LINE.exec(line);
    if (match) {
      const key = match[1]!;
      block.keys.push([key, number]);
      if (INLINE_COMMENT.test(match[2]!)) this.add(number, 'L7', `key ${key} carries an inline comment`, key);
    } else if (line.startsWith('#')) {
      const aboveKey = index + 1 < end && KEY_LINE.test(this.lines[index + 1]!);
      if (!this.master) this.comments.push([number, aboveKey]);
      else if (!aboveKey) this.add(number, 'L6', 'a key comment is not directly above its key line');
    } else if (strip(line)) {
      this.add(number, 'L3', 'the line is not a header, a comment or a key line');
    }
  }

  /**
   * Adds the findings of the comment lines once the kind of the file is known. The example of a
   * pair may hold one comment line directly above a key line, as the master does. Another plain
   * file holds no comment line.
   */
  checkComments(pairExample: boolean): void {
    for (const [number, aboveKey] of this.comments) {
      if (!pairExample) this.add(number, 'L3', 'a comment line in a plain file');
      else if (!aboveKey) this.add(number, 'L6', 'a key comment is not directly above its key line');
    }
  }
}

/** L4: the plain file's headers and keys follow the master's, and add none. */
function checkOrder(plain: FileCheck, master: FileCheck): void {
  const headers = new Map<string, number>();
  master.blocks.forEach((block, rank) => {
    if (block.header) headers.set(block.header, rank);
  });
  const home = new Map<string, [string, number]>();
  for (const block of master.blocks) {
    block.keys.forEach(([key], rank) => {
      if (block.header && !home.has(key)) home.set(key, [block.header, rank]);
    });
  }
  let lastHeader = -1;
  for (const block of plain.blocks) {
    if (block.header !== undefined) {
      const rank = headers.get(block.header);
      if (rank === undefined) plain.add(block.headerLine, 'L4', `the header ${plain.nameHeader(block)} is not in the master`);
      else if (rank <= lastHeader) plain.add(block.headerLine, 'L4', `the header ${plain.nameHeader(block)} is out of the master's order`);
      else lastHeader = rank;
    }
    let lastKey = -1;
    for (const [key, number] of block.keys) {
      const place = home.get(key);
      if (place === undefined) {
        plain.add(number, 'L4', `key ${key} is not in the master`, key);
        continue;
      }
      const [header, rank] = place;
      if (header !== block.header) plain.add(number, 'L4', `key ${key} belongs under '${header.slice(2)}' in the master`, key);
      else if (rank <= lastKey) plain.add(number, 'L4', `key ${key} is out of the master's key order`, key);
      else lastKey = rank;
    }
  }
}

const keyNames = (check: FileCheck): Set<string> => new Set(check.blocks.flatMap((block) => block.keys.map(([key]) => key)));

const sortFindings = <T extends FileFinding>(found: T[]): T[] =>
  found.sort((a, b) => byCodePoint(a.path, b.path) || a.line - b.line);

const withoutPath = ({ path: _path, ...finding }: FileFinding): LayoutFinding => finding;

/**
 * Checks one env file's text. Without `master`, the text is a master (L1 to L3, L5 to L7).
 * With `master`, the text is a plain file and L4 compares it with the master.
 * `plain: true` without a master checks a lone plain file with the rules that need no master.
 * `pairExample: true` without a master checks the example of a pair, such as `.env.ci.example`,
 * the same way, and also accepts a key comment as a master does.
 * A message names a header title only when `public` is set: use it only for a committed example.
 */
export function checkLayout(text: string, master?: string, opts: { plain?: boolean; pairExample?: boolean; public?: boolean } = {}): LayoutFinding[] {
  const isPublic = opts.public ?? false;
  const asMaster = master === undefined && !opts.plain && !opts.pairExample;
  const check = new FileCheck('', text, asMaster, isPublic).run();
  check.checkComments(master === undefined && (opts.pairExample ?? false));
  if (master !== undefined) checkOrder(check, new FileCheck('', master, true, isPublic).run());
  return sortFindings(check.findings).map(withoutPath);
}

const inScope = (name: string): boolean =>
  (name === '.env' || name.startsWith('.env.')) &&
  !NOT_ENV_SUFFIXES.some((suffix) => name.endsWith(suffix)) &&
  !name.slice('.env'.length).includes(PUSH_DIGEST);

/** `.env.<n>.example` whose keys the root master does not hold, or the example of `.env.ci`. */
function isPairMaster(name: string, checks: Map<string, FileCheck>, rootKeys: Set<string>): boolean {
  const check = checks.get(name);
  if (check === undefined || name === MASTER || !name.endsWith('.example')) return false;
  if (ALWAYS_PAIRED.has(name.slice(0, -'.example'.length))) return true;
  return ![...keyNames(check)].some((key) => rootKeys.has(key));
}

/** Checks every `.env*` file directly in `directory`. It does not recurse. */
export async function checkDir(directory: string): Promise<FileFinding[]> {
  const names = (await readdir(directory)).filter(inScope).sort(byCodePoint);
  const checks = new Map<string, FileCheck>();
  for (const name of names) {
    const path = joinPath(directory, name);
    if (!(await statIfExists(path))?.isFile()) continue;
    checks.set(name, new FileCheck(path, await readFile(path, 'utf8'), name === MASTER, path.endsWith('.example')).run());
  }
  const master = checks.get(MASTER);
  const rootKeys = master ? keyNames(master) : new Set<string>();
  for (const [name, check] of checks) {
    const example = `${name}.example`;
    if (name !== MASTER) check.checkComments(isPairMaster(name, checks, rootKeys));
    if (name === MASTER || isPairMaster(name, checks, rootKeys)) continue; // a pair master gets no order check
    if (isPairMaster(example, checks, rootKeys)) checkOrder(check, checks.get(example)!);
    else if (master !== undefined) checkOrder(check, master);
  }
  return sortFindings([...checks.values()].flatMap((check) => check.findings));
}

/** One finding as one line: `path:line Ln message`. */
export const formatFinding = (finding: FileFinding): string => `${finding.path}:${finding.line} ${finding.rule} ${finding.message}`;

/** `lw env check`: prints each finding and returns 1 on any finding, 0 on none, 2 for a DIR that does not exist. */
export async function runLayoutCheck(
  directories: string[],
  io: { out: (line: string) => void; err: (line: string) => void },
): Promise<number> {
  const found: FileFinding[] = [];
  for (const directory of directories) {
    if (!(await statIfExists(directory))?.isDirectory()) {
      io.err(`lw env check: not a directory: ${directory}`);
      return 2;
    }
    found.push(...(await checkDir(directory)));
  }
  for (const finding of found) io.out(formatFinding(finding));
  return found.length > 0 ? 1 : 0;
}
