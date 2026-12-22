// The table names in the text of an SQL statement. It reads the places where Postgres takes a
// relation, so a column or an alias with the name of a table does not count.

/** The words that a table name follows. */
const RELATION = new Set(['from', 'join', 'into', 'update', 'using', 'table', 'truncate']);
/** The words between such a word and the name. */
const MODIFIER = new Set(['only', 'lateral', 'table', 'if', 'not', 'exists']);
/** The words that end an entry of a table list, so they are no name and no alias. */
const CLAUSE = new Set([
  ...['where', 'join', 'inner', 'left', 'right', 'full', 'cross', 'natural', 'on', 'using', 'set', 'group', 'order', 'having'],
  ...['limit', 'offset', 'fetch', 'union', 'except', 'intersect', 'returning', 'for', 'window', 'values', 'select'],
]);

interface Token {
  /** The text. A word without quotes is in lower case, as Postgres folds it. */
  text: string;
  kind: 'word' | 'quoted' | 'mark';
}

const COMMENT_OR_STRING = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g;
const TOKEN = /"((?:[^"]|"")+)"|([A-Za-z_][\w$]*)|\S/g;

function tokens(sql: string): Token[] {
  const code = sql.replace(COMMENT_OR_STRING, (part) => (part.startsWith("'") ? ' ? ' : ' '));
  return [...code.matchAll(TOKEN)].map(([text, quoted, word]): Token => {
    if (quoted !== undefined) return { text: quoted.replaceAll('""', '"'), kind: 'quoted' };
    return word !== undefined ? { text: word.toLowerCase(), kind: 'word' } : { text, kind: 'mark' };
  });
}

/** Reads one table list, such as `a, public.b as x, (select ...) y`. */
class ListReader {
  constructor(
    private readonly list: Token[],
    private at: number,
    private readonly out: Set<string>,
  ) {}

  read(): void {
    do {
      while (this.word(MODIFIER)) this.at += 1;
      if (this.mark('(')) this.skipParentheses();
      else if (!this.name()) return;
      if (this.list[this.at]?.text === 'as') this.at += 1;
      if (this.list[this.at] !== undefined && this.list[this.at]?.kind !== 'mark' && !this.word(CLAUSE)) this.at += 1;
    } while (this.comma());
  }

  private mark(text: string): boolean {
    const token = this.list[this.at];
    return token?.kind === 'mark' && token.text === text;
  }

  private word(words: Set<string>): boolean {
    const token = this.list[this.at];
    return token?.kind === 'word' && words.has(token.text);
  }

  private comma(): boolean {
    if (!this.mark(',')) return false;
    this.at += 1;
    return true;
  }

  private skipParentheses(): void {
    let depth = 0;
    do {
      depth += this.mark('(') ? 1 : this.mark(')') ? -1 : 0;
      this.at += 1;
    } while (depth > 0 && this.at < this.list.length);
  }

  /** Reads a name with its schema. False when none stands here. A `?` is a value that the text does not show. */
  private name(): boolean {
    const first = this.list[this.at];
    if (first === undefined || this.word(CLAUSE) || (first.kind === 'mark' && first.text !== '?')) return false;
    while (this.list[this.at + 1]?.text === '.' && this.list[this.at + 2] !== undefined) this.at += 2;
    const last = this.list[this.at] as Token;
    if (last.kind !== 'mark') this.out.add(last.text);
    this.at += 1;
    return true;
  }
}

/** The names of the tables that `sql` reads or writes, without their schema. */
export function sqlTables(sql: string): Set<string> {
  const list = tokens(sql);
  const out = new Set<string>();
  for (const [i, word] of list.entries()) {
    if (word.kind !== 'word' || !RELATION.has(word.text)) continue;
    // `a is distinct from b` compares two values.
    if (word.text === 'from' && list[i - 1]?.text === 'distinct') continue;
    new ListReader(list, i + 1, out).read();
  }
  return out;
}
