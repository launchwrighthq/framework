// SQL text forms that the snapshot compares: a check condition is equal when its normal form is equal.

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
