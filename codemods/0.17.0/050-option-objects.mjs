// 0.17.0 moves boolean switches of public methods into option objects. This codemod rewrites the
// calls of a project with a literal `true` or `false`:
//   proxy.lease(identity, true)                    -> proxy.lease(identity, { sticky: true })
//   proxy.lease(identity, false, { country })      -> proxy.lease(identity, { sticky: false, country })
//   payments.cancelSubscription(actor, id, false)  -> payments.cancelSubscription(actor, id, { atPeriodEnd: false })
// A call whose switch is an expression such as `!rotate` stays as it is, and the codemod names its
// file and line. It is safe to run twice.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const SOURCE = /\.(mts|cts|ts|tsx|mjs|cjs|js|jsx)$/;
const SKIP = new Set(['node_modules', 'dist', 'build', 'coverage']);

/** Each method: the argument count before the switch, and the option key it becomes. */
const METHODS = [
  { name: 'lease', before: 1, key: 'sticky' },
  { name: 'cancelSubscription', before: 2, key: 'atPeriodEnd' },
];

function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(path));
    else if (SOURCE.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(path);
  }
  return out.sort();
}

/** The top-level arguments of the call whose `(` is at `open`, and the index of its `)`, or null. */
function callArgs(text, open) {
  const args = [];
  let depth = 0;
  let quote = null;
  let start = open + 1;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote !== null) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      depth--;
      if (depth === 0) {
        if (text.slice(start, i).trim() !== '') args.push(text.slice(start, i));
        return { args, close: i };
      }
    } else if (c === ',' && depth === 1) {
      args.push(text.slice(start, i));
      start = i + 1;
    }
  }
  return null;
}

/** The new argument list of one call, `unchanged` when it already takes an option object, or `manual`. */
function rewriteArgs(args, method) {
  if (args.length <= method.before) return 'unchanged';
  const flag = args[method.before].trim();
  const rest = args.slice(method.before + 1).map((a) => a.trim());
  if (flag.startsWith('{') && rest.length === 0) return 'unchanged';
  if (flag !== 'true' && flag !== 'false') {
    // A name alone can be an option object of the new form. A third argument or an operator is the old form.
    return rest.length > 0 || /[!=<>&|?]/.test(flag) ? 'manual' : 'unchanged';
  }
  const head = args.slice(0, method.before).map((a, i) => (i === 0 ? a.trim() : ` ${a.trim()}`));
  const extra = rest[0];
  let options = `{ ${method.key}: ${flag} }`;
  if (extra !== undefined && /^\{[\s\S]*\}$/.test(extra)) {
    const inner = extra.slice(1, -1).trim();
    options = inner === '' ? options : `{ ${method.key}: ${flag}, ${inner} }`;
  } else if (extra !== undefined) {
    options = `{ ${method.key}: ${flag}, ...${extra} }`;
  }
  return `${head.join(',')}, ${options}`;
}

/** The text with each switch call rewritten, the count, and the line of each call left to the reader. */
export function rewriteOptionCalls(text) {
  let out = '';
  let pos = 0;
  let count = 0;
  const manual = [];
  const call = new RegExp(`\\.(${METHODS.map((m) => m.name).join('|')})\\s*\\(`, 'g');
  for (let m = call.exec(text); m !== null; m = call.exec(text)) {
    const method = METHODS.find((x) => x.name === m[1]);
    const open = m.index + m[0].length - 1;
    const parsed = callArgs(text, open);
    if (parsed === null) continue;
    const next = rewriteArgs(parsed.args, method);
    if (next === 'unchanged') continue;
    if (next === 'manual') {
      manual.push(text.slice(0, m.index).split('\n').length);
      continue;
    }
    out += `${text.slice(pos, open + 1)}${next})`;
    pos = parsed.close + 1;
    call.lastIndex = pos;
    count += 1;
  }
  return { text: out + text.slice(pos), count, manual };
}

/** @param {{ root: string, from: string, to: string, out: (line: string) => void }} ctx */
export default async function optionObjects(ctx) {
  const say = (line) => ctx.out(`0.17.0 option objects: ${line}`);
  for (const file of filesUnder(ctx.root)) {
    const text = readFileSync(file, 'utf8');
    if (!METHODS.some((m) => text.includes(`.${m.name}`))) continue;
    const { text: next, count, manual } = rewriteOptionCalls(text);
    const rel = relative(ctx.root, file);
    if (count > 0) {
      writeFileSync(file, next);
      say(`rewrote ${count} call${count === 1 ? '' : 's'} in ${rel}`);
    }
    for (const line of manual) say(`${rel}:${line} passes a switch that is not true or false: move it into the option object by hand`);
  }
}
