// Turns the glob of a `COPY` or `ADD` source into a regular expression.

/**
 * The regular expression of a `COPY` glob, or undefined for a wrong one. Docker matches with
 * `filepath.Match` of Go: `*` takes dot files, braces are plain text, and only `^` negates a class.
 */
export function copyPattern(glob: string): RegExp | undefined {
  const token = /(^|\/)\*\*(\/|$)|\*+|\?|\[(\^?)((?:\\.|[^\]\\])+)\]|\\(.)|([^*?])/gs;
  const source = glob.replace(token, (whole: string, before?: string, after?: string, negated?: string, members?: string, escaped?: string, plain?: string) => {
    if (after !== undefined) return `${before ?? ''}${after === '/' ? '(?:.*/)?' : '.*'}`;
    if (members !== undefined) return `[${negated ?? ''}${members.replace(/[[^]/g, '\\$&')}]`;
    const literal = escaped ?? plain;
    if (literal !== undefined) return literal.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
    return whole === '?' ? '[^/]' : '[^/]*';
  });
  try {
    return new RegExp(`^${source}$`, 's');
  } catch (err) {
    // A range such as [z-a]: Docker refuses it too.
    if (err instanceof SyntaxError) return undefined;
    throw err;
  }
}
