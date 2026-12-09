// SQL text forms that the snapshot compares: a check condition is equal when its normal form is equal.

/** A literal in single quotes, with `''` as a quote inside it. */
const LITERAL = /('(?:[^']|'')*')/;

/**
 * `text` with each run of whitespace outside a quoted part as one space, and no space at the ends.
 * A part in single quotes (a literal) or double quotes (a name) stays as it is.
 */
export function normalizeSql(text: string): string {
  let out = '';
  let quote: string | null = null;
  let space = false;
  for (const char of text.trim()) {
    if (quote === null && /\s/.test(char)) {
      space = true;
      continue;
    }
    if (space) out += ' ';
    space = false;
    out += char;
    if (quote === null && (char === "'" || char === '"')) quote = char;
    else if (char === quote) quote = null;
  }
  return out;
}

/**
 * A check condition or a partial index condition of table `table` in the form that two writers
 * share. drizzle-kit writes a column as `"<table>"."<column>"`, and the snapshot as `"<column>"`.
 * This form drops the `"<table>".` qualifier outside a literal, then applies `normalizeSql`.
 */
export function comparableSql(text: string, table: string): string {
  const qualifier = `"${table.replaceAll('"', '""')}".`;
  const parts = text.split(LITERAL).map((part, i) => (i % 2 === 1 ? part : part.replaceAll(qualifier, '')));
  return normalizeSql(parts.join(''));
}
