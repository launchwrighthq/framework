// The release id comes from config section `stamp`. This codemod
// removes the hand-set release strings: `client.release` and `console.release` and the `release`
// option of each `sentry` driver in `launchwright.config.ts`, and the `release` prop of
// `<ConsoleApp>` in `apps/`. It writes `VERSION` from the root `package.json` version, else 0.1.0,
// and `CHANGELOG.md` with a title and no section when the project has none. It is safe to run twice.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NEW_VERSION = '0.1.0';
const CHANGELOG = '# Changelog\n\n`lw release` writes one section per release here, newest first.\n';
const CLOSE = { '{': '}', '[': ']', '(': ')' };

/** The index after the string or comment that starts at `i`, or `i` when none starts there. */
function skipQuoted(text, i) {
  const c = text[i];
  if (c === '/' && text[i + 1] === '/') {
    const end = text.indexOf('\n', i);
    return end === -1 ? text.length : end;
  }
  if (c === '/' && text[i + 1] === '*') {
    const end = text.indexOf('*/', i + 2);
    return end === -1 ? text.length : end + 2;
  }
  if (c !== '"' && c !== "'" && c !== '`') return i;
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === c) return j + 1;
  }
  return text.length;
}

/** The index of the bracket that closes the one at `open`. */
function matchBracket(text, open) {
  const stack = [CLOSE[text[open]]];
  for (let i = open + 1; i < text.length; i++) {
    const after = skipQuoted(text, i);
    if (after !== i) {
      i = after - 1;
      continue;
    }
    const c = text[i];
    if (c in CLOSE) stack.push(CLOSE[c]);
    else if (c === stack.at(-1)) {
      stack.pop();
      if (stack.length === 0) return i;
    }
  }
  throw new Error(`no closing bracket for the one at offset ${open}`);
}

/** The index of the `,` or the closing bracket that ends the value starting at `i`. */
function valueEnd(text, i) {
  for (; i < text.length; i++) {
    const after = skipQuoted(text, i);
    if (after !== i) {
      i = after - 1;
      continue;
    }
    if (text[i] in CLOSE) i = matchBracket(text, i);
    else if (text[i] === ',' || text[i] === '}') return i;
  }
  return text.length;
}

/** `text` without the property `name` of the object literal whose `{` is at `open`. Null when it has none. */
function withoutProperty(text, open, name) {
  const close = matchBracket(text, open);
  const key = new RegExp(`^(['"]?)${name}\\1\\s*:`);
  let i = open + 1;
  while (i < close) {
    while (i < close && /\s/.test(text[i])) i++;
    const after = skipQuoted(text, i);
    if (after !== i && text[i] === '/') {
      i = after;
      continue;
    }
    const match = key.exec(text.slice(i, close));
    const end = valueEnd(text, i);
    if (match === null) {
      i = end + 1;
      continue;
    }
    let start = i;
    let stop;
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    const ownLine = /^\s*$/.test(text.slice(lineStart, start));
    if (text[end] === ',') {
      stop = end + 1;
      while (text[stop] === ' ' || text[stop] === '\t') stop++;
      if (ownLine && text.startsWith('//', stop)) stop = text.indexOf('\n', stop) === -1 ? text.length : text.indexOf('\n', stop);
      if (ownLine && text[stop] === '\n') {
        start = lineStart;
        stop++;
      }
    } else {
      stop = end;
      while (stop > start && /\s/.test(text[stop - 1])) stop--;
      let back = start;
      while (back > open + 1 && /\s/.test(text[back - 1])) back--;
      if (text[back - 1] === ',') start = back - 1;
    }
    const out = text.slice(0, start) + text.slice(stop);
    const emptyClose = matchBracket(out, open);
    return /^\s*$/.test(out.slice(open + 1, emptyClose)) ? `${out.slice(0, open)}{}${out.slice(emptyClose + 1)}` : out;
  }
  return null;
}

/** Removes property `name` from every object literal that is the value of key `owner`. Gives the new text and the count. */
function removeFrom(text, owner, name) {
  const find = new RegExp(`(^|[\\s{,])(['"]?)${owner}\\2\\s*:\\s*\\{`, 'g');
  let count = 0;
  let from = 0;
  for (;;) {
    find.lastIndex = from;
    const match = find.exec(text);
    if (match === null) return { text, count };
    const open = match.index + match[0].length - 1;
    const next = withoutProperty(text, open, name);
    if (next !== null) {
      text = next;
      count++;
    }
    from = open + 1;
  }
}

/** Removes the `release` attribute of each `<ConsoleApp ...>` element. Gives the new text and the count. */
function removeConsoleAppRelease(text) {
  let count = 0;
  let from = 0;
  for (;;) {
    const at = text.indexOf('<ConsoleApp', from);
    if (at === -1) return { text, count };
    let i = at + '<ConsoleApp'.length;
    for (;;) {
      const space = i;
      while (/\s/.test(text[i] ?? '')) i++;
      if (i >= text.length || text[i] === '>' || text.startsWith('/>', i)) break;
      if (text[i] === '{') {
        i = matchBracket(text, i) + 1;
        continue;
      }
      const attr = /^[\w:-]+/.exec(text.slice(i))?.[0];
      if (attr === undefined) break;
      let end = i + attr.length;
      if (text[end] === '=') {
        end++;
        end = text[end] === '{' ? matchBracket(text, end) + 1 : skipQuoted(text, end);
      }
      if (attr === 'release') {
        text = text.slice(0, space) + text.slice(end);
        count++;
        i = space;
      } else i = end;
    }
    from = at + 1;
  }
}

function sourceFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(tsx|jsx)$/.test(entry.name)) out.push(path);
  }
  return out.sort();
}

function rootVersion(root) {
  const file = join(root, 'package.json');
  if (!existsSync(file)) return { version: NEW_VERSION, from: 'the default' };
  let version;
  try {
    version = JSON.parse(readFileSync(file, 'utf8')).version;
  } catch (cause) {
    throw new Error(`${file} is not valid JSON`, { cause });
  }
  return typeof version === 'string' && SEMVER.test(version) ? { version, from: 'package.json' } : { version: NEW_VERSION, from: 'the default' };
}

/** @param {{ root: string, from: string, to: string, out: (line: string) => void }} ctx */
export default async function releaseStamp(ctx) {
  const say = (line) => ctx.out(`0.2.0 release stamp: ${line}`);
  const configFile = join(ctx.root, 'launchwright.config.ts');
  if (existsSync(configFile)) {
    const before = readFileSync(configFile, 'utf8');
    let text = before;
    for (const owner of ['client', 'console', 'sentry']) {
      const result = removeFrom(text, owner, 'release');
      text = result.text;
      if (result.count > 0) say(`removed ${owner}.release from launchwright.config.ts`);
    }
    if (text !== before) writeFileSync(configFile, text);
  }
  for (const file of sourceFiles(join(ctx.root, 'apps'))) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('<ConsoleApp')) continue;
    const result = removeConsoleAppRelease(text);
    if (result.count === 0) continue;
    writeFileSync(file, result.text);
    say(`removed the release prop of ConsoleApp in ${relative(ctx.root, file)}`);
  }
  if (!existsSync(join(ctx.root, 'VERSION'))) {
    const { version, from } = rootVersion(ctx.root);
    writeFileSync(join(ctx.root, 'VERSION'), `${version}\n`);
    say(`wrote VERSION ${version} from ${from}`);
  }
  if (!existsSync(join(ctx.root, 'CHANGELOG.md'))) {
    writeFileSync(join(ctx.root, 'CHANGELOG.md'), CHANGELOG);
    say('wrote CHANGELOG.md with a title and no section');
  }
}
