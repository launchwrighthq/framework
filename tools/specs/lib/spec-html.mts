/**
 * A minimal HTML tokenizer for this repository's hand-written specs.
 *
 * It exists because a regex is provably wrong here. Several specs put a literal, unescaped
 * `<` inside a `<pre>` -- a shell arrow such as `session <- app-svc session set` -- and a
 * stripper that reads from `<` to the next `>` deletes the rest of the line. A faithful
 * conversion then looks like it INVENTED words, which is the hardest kind of report to
 * argue with. So this parses: a `<` not followed by a letter, `/`, `!` or `?` is text.
 *
 * It is deliberately not a DOM. It emits a flat token stream and leaves nesting to the
 * caller, because both callers (the converter and the fidelity checker) want a walk rather
 * than a tree. Three exports:
 *
 *   tokenize(html)     -> the token stream
 *   visibleText(html)  -> what a reader would see, entity-decoded, whitespace collapsed
 *   styleBlocks(html)  -> the contents of every <style>, for the caller to read CSS from
 */

export type Token =
  | { kind: 'open'; tag: string; attrs: Record<string, string>; selfClosing: boolean }
  | { kind: 'close'; tag: string }
  | { kind: 'text'; text: string };

/** Elements that never take a close tag, so a stack must not wait for one. */
export const VOID_TAGS: ReadonlySet<string> = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** Elements whose content is text, not markup: a `<` inside them opens nothing. */
const RAW_TEXT: ReadonlySet<string> = new Set(['script', 'style']);

/** Elements that carry no text a reader sees. `visibleText` skips their whole subtree. */
const INVISIBLE: ReadonlySet<string> = new Set(['head', 'script', 'style', 'title']);

/**
 * The named entities this corpus actually uses, counted across all 34 specs, plus the few
 * an author is likely to reach for next. An unknown name is left alone rather than guessed
 * at: printing `&foo;` verbatim is a visible defect, and inventing a character is not.
 */
const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  bull: '•',
  copy: '©',
  deg: '°',
  gt: '>',
  harr: '↔',
  hellip: '…',
  laquo: '«',
  larr: '←',
  ldquo: '“',
  le: '≤',
  lsquo: '‘',
  lt: '<',
  mdash: '—',
  middot: '·',
  nbsp: ' ',
  ndash: '–',
  ne: '≠',
  ge: '≥',
  quot: '"',
  raquo: '»',
  rarr: '→',
  rdquo: '”',
  reg: '®',
  rsaquo: '›',
  lsaquo: '‹',
  rsquo: '’',
  sect: '§',
  times: '×',
  trade: '™',
};

/** Decode the character references a text node may carry. */
export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[body] ?? whole;
  });
}

/**
 * The index of the `>` that closes the tag opening at `start`, ignoring quoted attributes.
 *
 * Exported because the converter lifts whole `<svg>` elements out of the source BEFORE
 * tokenizing, and has to find each element's real end. A second scanner that "just looks
 * for the next `>`" would stop inside an attribute value and cut the element in half.
 */
export function tagEnd(html: string, start: number): number {
  let quote = '';
  for (let i = start + 1; i < html.length; i += 1) {
    const ch = html[i] as string;
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i;
  }
  return -1;
}

const ATTR = /([A-Za-z_:][-.\w:]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR.lastIndex = 0;
  for (let m = ATTR.exec(source); m; m = ATTR.exec(source)) {
    const raw = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[(m[1] as string).toLowerCase()] = decodeEntities(raw);
  }
  return attrs;
}

export function tokenize(html: string): Token[] {
  const out: Token[] = [];
  let text = '';
  let i = 0;

  const flush = (): void => {
    if (text) {
      out.push({ kind: 'text', text: decodeEntities(text) });
      text = '';
    }
  };

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      text += html.slice(i);
      break;
    }
    text += html.slice(i, lt);

    const next = html[lt + 1] ?? '';
    // The whole reason this file is not a regex: `a <- b` is text, not a tag.
    if (!/[A-Za-z!/?]/.test(next)) {
      text += '<';
      i = lt + 1;
      continue;
    }
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    const end = tagEnd(html, lt);
    if (end < 0) {
      // An unterminated `<` at the end of the file is text, not a truncated tag.
      text += html.slice(lt);
      break;
    }
    const inner = html.slice(lt + 1, end);
    if (inner.startsWith('!') || inner.startsWith('?')) {
      i = end + 1;
      continue;
    }
    const name = /^\/?\s*([A-Za-z][-.\w:]*)/.exec(inner);
    if (!name) {
      text += html.slice(lt, end + 1);
      i = end + 1;
      continue;
    }
    const tag = (name[1] as string).toLowerCase();
    flush();
    if (inner.startsWith('/')) {
      out.push({ kind: 'close', tag });
      i = end + 1;
      continue;
    }
    const rest = inner.slice((name[0] as string).length);
    const selfClosing = rest.trimEnd().endsWith('/') || VOID_TAGS.has(tag);
    out.push({ kind: 'open', tag, attrs: parseAttrs(rest), selfClosing });
    i = end + 1;

    if (RAW_TEXT.has(tag) && !rest.trimEnd().endsWith('/')) {
      // CSS and JS are text: a `>` in `a > b` must not close anything, and an `&` in them
      // is not a character reference, so this content is handed over undecoded.
      const close = html.toLowerCase().indexOf(`</${tag}`, i);
      const stop = close < 0 ? html.length : close;
      const body = html.slice(i, stop);
      if (body) out.push({ kind: 'text', text: body });
      if (close < 0) break;
      const closeEnd = tagEnd(html, close);
      out.push({ kind: 'close', tag });
      i = closeEnd < 0 ? html.length : closeEnd + 1;
    }
  }
  flush();
  return out;
}

/**
 * Pop the stack back to the nearest frame carrying `tag`, and report what was popped.
 *
 * Hand-written HTML leaves tags unclosed. Deleting only the matching entry, as a stricter
 * walk would, leaves the orphans above it on the stack forever, and a skip that never
 * clears swallows the rest of the document.
 */
export function popTo<T extends { tag: string }>(stack: T[], tag: string): T[] {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if ((stack[i] as T).tag === tag) return stack.splice(i);
  }
  return [];
}

/**
 * The text a reader sees, with `<head>`, `<style>`, `<script>` and `<title>` removed.
 *
 * Whitespace is collapsed to single spaces, including the newlines inside a `<pre>`. This
 * answers "which words are on the page", which is the only question a fidelity check can
 * ask of text; whether a diagram kept its SHAPE needs its own assertion elsewhere.
 */
export function visibleText(html: string): string {
  const parts: string[] = [];
  const skipped: { tag: string }[] = [];

  for (const token of tokenize(html)) {
    if (token.kind === 'open') {
      if (skipped.length > 0) {
        if (!token.selfClosing) skipped.push({ tag: token.tag });
      } else if (INVISIBLE.has(token.tag)) {
        if (!token.selfClosing) skipped.push({ tag: token.tag });
      } else {
        // A boundary is a word break: `<span>2</span>Problem` is two words, not `2Problem`.
        parts.push(' ');
      }
      continue;
    }
    if (token.kind === 'close') {
      if (skipped.length > 0) popTo(skipped, token.tag);
      else parts.push(' ');
      continue;
    }
    if (skipped.length === 0) parts.push(token.text);
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/** The contents of every `<style>` element, in document order. */
export function styleBlocks(html: string): string[] {
  const blocks: string[] = [];
  let inside = false;
  for (const token of tokenize(html)) {
    if (token.kind === 'open' && token.tag === 'style') inside = !token.selfClosing;
    else if (token.kind === 'close' && token.tag === 'style') inside = false;
    else if (token.kind === 'text' && inside) blocks.push(token.text);
  }
  return blocks;
}
