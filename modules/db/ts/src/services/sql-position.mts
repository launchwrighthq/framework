// Reads SQL text piece by piece and tells which identifiers stand where Postgres takes a table.

/** Keywords that a table follows. After those of `LISTS`, a comma starts the next table. */
const LISTS = new Set(['from', 'using', 'truncate', 'table', 'lock', 'analyze', 'vacuum']);
const SINGLES = new Set(['join', 'update', 'into', 'copy', 'cluster', 'references']);
/** Words that can stand between such a keyword and its table. */
const BETWEEN = new Set(['only', 'lateral', 'if', 'not', 'exists', 'concurrently', 'materialized', 'foreign', 'temp', 'temporary', 'unlogged', 'verbose', 'full', 'freeze']);
/** Words that end a list of tables. */
const ENDS = new Set(['where', 'group', 'order', 'having', 'limit', 'offset', 'union', 'intersect', 'except', 'select', 'returning', 'set', 'values', 'window', 'fetch', 'for']);
/** Functions with a `from` between their arguments. */
const FROM_FUNCTIONS = new Set(['extract', 'trim', 'substring', 'overlay']);

const TOKEN = new RegExp(
  [
    String.raw`(?<space>\s+|--[^\n]*\n)`,
    String.raw`(?<literal>[eE]'(?:[^'\\]|\\[\s\S]|'')*'|'(?:[^']|'')*'|\$(?<tag>(?:[A-Za-z_]\w*)?)\$[\s\S]*?\$\k<tag>\$)`,
    String.raw`"(?<quoted>(?:[^"]|"")*)"`,
    String.raw`(?<word>[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*)`,
    String.raw`(?<open>--|'|"|\$(?:[A-Za-z_]\w*)?\$)`,
    String.raw`(?<mark>[\s\S])`,
  ].join('|'),
  'y',
);

/** One parenthesis level. `expect`: the next identifier is a table. `list`: a comma expects a table again. */
interface Level {
  expect: boolean;
  list: boolean;
  /** The word before the parenthesis. */
  readonly call: string;
}

/** How the SQL names a table: in its text, or in an identifier chunk. */
export type NamedBy = 'text' | 'identifier';

/** The index after the block comment that starts at `from`, which can hold comments, or -1 while it is open. */
function commentEnd(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length - 1; i++) {
    const pair = text.slice(i, i + 2);
    if (pair !== '/*' && pair !== '*/') continue;
    depth += pair === '/*' ? 1 : -1;
    i++;
    if (depth === 0) return i + 1;
  }
  return -1;
}

/** Follows the SQL that its owner feeds in render order, and calls `onTable` for each table name. */
export class SqlPosition {
  private readonly levels: Level[];
  /** Text that waits for its end: the next chunk can go on with its last word, comment or string. */
  private buffer = '';
  /** A name in table position. A dot after it makes it a schema. */
  private candidate: { name: string; by: NamedBy } | undefined;
  private word = '';
  private afterDot = false;

  /** `start` is `table` for SQL that stands after `from` or `join`. */
  constructor(
    private readonly onTable: (name: string, by: NamedBy) => void,
    start: 'table' | 'expression',
  ) {
    this.levels = [{ expect: start === 'table', list: start === 'table', call: '' }];
  }

  text(sql: string): void {
    this.buffer += sql;
  }

  identifier(name: string): void {
    this.read();
    // The buffer keeps an open comment or string, and the name is then a part of it.
    if (this.buffer === '') this.take(name, 'identifier');
  }

  /** A value, a filtered query or a table object: one operand that names no table by itself. */
  operand(): void {
    this.read();
    if (this.buffer === '') this.other();
  }

  /** Reports a name that waits for the chunk after it. */
  end(): void {
    this.read();
    this.settle();
  }

  private get level(): Level {
    return this.levels.at(-1) as Level;
  }

  private read(): void {
    let at = 0;
    while (at < this.buffer.length) {
      if (this.buffer.startsWith('/*', at)) {
        const end = commentEnd(this.buffer, at);
        if (end < 0) break;
        at = end;
        continue;
      }
      TOKEN.lastIndex = at;
      const { groups = {}, 0: token } = TOKEN.exec(this.buffer) as RegExpExecArray;
      if (groups['open'] !== undefined) break;
      at += token.length;
      if (groups['space'] !== undefined) continue;
      if (groups['word'] !== undefined) this.takeWord(groups['word'].toLowerCase());
      else if (groups['quoted'] !== undefined) this.take(groups['quoted'].replaceAll('""', '"'), 'text');
      else if (groups['literal'] !== undefined) this.other();
      else this.takeMark(token);
    }
    this.buffer = this.buffer.slice(at);
  }

  private settle(): void {
    const found = this.candidate;
    this.candidate = undefined;
    if (found) this.onTable(found.name, found.by);
  }

  private take(name: string, by: NamedBy): void {
    this.settle();
    if (this.level.expect) this.candidate = { name, by };
    this.level.expect = false;
    this.afterDot = false;
    this.word = '';
  }

  private takeWord(word: string): void {
    const { level, word: before } = this;
    const starts = LISTS.has(word) || SINGLES.has(word);
    if (this.afterDot || !(starts || BETWEEN.has(word) || ENDS.has(word) || word === 'on')) {
      this.take(word, 'text');
      this.word = word;
      return;
    }
    this.settle();
    this.word = word;
    if (BETWEEN.has(word)) return;
    // `a is distinct from b` and `extract(year from b)` name no table.
    const operator = word === 'from' && (before === 'distinct' || FROM_FUNCTIONS.has(level.call));
    level.expect = starts && !operator;
    if (LISTS.has(word) && !operator) level.list = true;
    // `on` ends no list: `from a join b on true, c`.
    else if (ENDS.has(word)) level.list = false;
  }

  private takeMark(mark: string): void {
    if (mark === '.' && this.candidate !== undefined) {
      this.candidate = undefined;
      this.level.expect = true;
      this.afterDot = true;
      return;
    }
    const call = this.word;
    const { expect, list } = this.level;
    this.other();
    if (mark === '.') this.afterDot = true;
    else if (mark === ',') this.level.expect = list;
    else if (mark === '(') this.levels.push({ expect, list: expect, call });
    else if (mark === ')' && this.levels.length > 1) this.levels.pop();
    else if (mark === ';') this.levels.splice(0, this.levels.length, { expect: false, list: false, call: '' });
  }

  private other(): void {
    this.settle();
    this.level.expect = false;
    this.afterDot = false;
    this.word = '';
  }
}
