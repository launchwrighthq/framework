// The `when` globs of a `ci.gate` step as the `inputs=` patterns of a devbox step. devbox reads a
// path that ends in `/` as a folder and everything under it, and `*` and `?` also match `/`. So a
// pattern here can match more files than its glob, and never fewer.

/** The alternatives of the first brace group of `glob`, each expanded again. */
function braces(glob: string): string[] {
  const open = glob.indexOf('{');
  if (open < 0) return [glob];
  const parts: string[] = [];
  let depth = 0;
  let from = open + 1;
  for (let i = open; i < glob.length; i++) {
    const c = glob[i];
    if (c === '{') depth += 1;
    else if (c === ',' && depth === 1) {
      parts.push(glob.slice(from, i));
      from = i + 1;
    } else if (c === '}' && --depth === 0) {
      parts.push(glob.slice(from, i));
      const rest = glob.slice(i + 1);
      return parts.flatMap((part) => braces(`${glob.slice(0, open)}${part}${rest}`));
    }
  }
  // An open brace with no end is a plain character.
  return [glob];
}

/** `a/**\/b` as the patterns without and with folders in between. Each `**` gives both. */
function stars(glob: string): string[] {
  const at = glob.indexOf('**/');
  if (at < 0) return [glob.replace(/\*{2,}/g, '*')];
  const head = glob.slice(0, at);
  const rest = glob.slice(at + 3);
  // A `*` after the folders already matches them.
  const tails = rest.startsWith('*') ? [rest] : [rest, `*/${rest}`];
  return tails.flatMap((tail) => stars(`${head}${tail}`));
}

/** The `inputs=` patterns of the globs `when`, sorted, each once. */
export function devboxInputs(when: readonly string[]): string[] {
  const out = new Set<string>();
  for (const glob of when.flatMap(braces)) {
    // devbox splits the patterns at commas and the line at spaces, and knows no pattern list `+(a|b)`.
    const plain = glob
      .replace(/^(?:\.\/)+/, '')
      .replace(/[@?+*!]\([^)]*\)/g, '*')
      .replace(/[\s,]/g, '?');
    const folder = /^(.+)\/\*\*(?:\/\*)?$/.exec(plain)?.[1];
    for (const pattern of folder === undefined ? stars(plain) : stars(folder).map((f) => `${f}/`)) out.add(pattern);
  }
  return [...out].sort();
}
