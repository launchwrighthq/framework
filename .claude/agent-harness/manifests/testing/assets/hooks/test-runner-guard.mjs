#!/usr/bin/env node
// Refuses a raw test runner (vitest, pytest) and names the `lw test` command for the same paths
// (spec 2.15 layer 4). A raw runner has no tier, no guards, no worker count and no run record.
//
// Silent for every other command. An `allow` from a PreToolUse hook would bypass the permission
// rules, so this hook only denies or says nothing.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Wrappers that run the words after them. Their options and a duration are skipped too. */
const PREFIXES = new Set(['timeout', 'nice', 'ionice', 'time', 'env', 'command', 'exec', 'nohup', 'stdbuf', 'sudo', 'xargs']);
/** The options of a wrapper that take a value as the next word: `timeout -s KILL 60 vitest`. */
const PREFIX_VALUED = {
  timeout: ['-s', '--signal', '-k', '--kill-after'],
  nice: ['-n', '--adjustment'],
  ionice: ['-c', '--class', '-n', '--classdata'],
  env: ['-u', '--unset', '-C', '--chdir'],
  stdbuf: ['-i', '-o', '-e'],
  sudo: ['-u', '--user', '-g', '--group', '-D', '--chdir', '-h', '--host', '-p', '--prompt'],
  xargs: ['-I', '-n', '-P', '-L', '-d', '-E', '-a', '-s', '--max-args', '--max-procs', '--delimiter', '--arg-file', '--replace'],
};
/** Shell words that start a command: `{ pytest; }`, `if x; then pytest; fi`, `while x; do pytest; done`. */
const KEYWORDS = new Set(['{', '!', 'if', 'then', 'elif', 'else', 'while', 'until', 'do']);
const SHELLS = new Set(['bash', 'sh', 'zsh']);
const PACKAGE_RUNNERS = new Set(['npx', 'bunx', 'pnpx', 'uvx']);
/** Package managers that run a tool after `run`, `exec` or `dlx`, and pnpm or yarn also with the tool name alone. */
const MANAGERS = new Set(['pnpm', 'yarn', 'npm', 'uv', 'poetry', 'pipenv', 'hatch']);
/** Options of the runners and launchers that take a value as the next word. */
const VALUED = new Set([
  '-k', '-m', '-n', '-p', '-c', '-o', '-t', '-r', '-C',
  '--project', '--root', '--dir', '--config', '--reporter', '--outputFile', '--testNamePattern', '--shard', '--pool',
  '--maxfail', '--rootdir', '--durations', '--tb', '--deselect', '--ignore', '--junitxml', '--log-level', '--basetemp',
  '--package', '--with', '--python', '--filter', '--prefix', '--from', '--group', '--extra',
  '-F', '--directory', '--cwd',
]);

const OPERATOR = /^(?:;|&&|\|\||\||&|\(|\))$/;

/** A heredoc start: `<<WORD`, `<<-WORD`, `<<'WORD'` or `<<"WORD"`, never the here-string `<<<`. */
const HEREDOC = /(?<!<)<<(-?)\s*(['"]?)([A-Za-z_][\w-]*)\2/g;

/**
 * The shell text without the body of each heredoc. A body is data, such as a commit message
 * that names `pytest`, so it is never a command. Each body ends at the line that holds its word
 * (after leading tabs for `<<-`), in the order the heredocs start on their line.
 */
export function withoutHeredocs(text) {
  const out = [];
  const pending = [];
  for (const line of text.split('\n')) {
    if (pending.length > 0) {
      const { tabs, word } = pending[0];
      if ((tabs ? line.replace(/^\t+/, '') : line) === word) pending.shift();
      continue;
    }
    out.push(line);
    for (const m of line.matchAll(HEREDOC)) pending.push({ tabs: m[1] === '-', word: m[3] });
  }
  return out.join('\n');
}

/** The command words of a shell text, split at `;`, `&&`, `||`, `|`, `&` and new lines. Quotes are removed. */
function segments(text) {
  const tokens = withoutHeredocs(text).replace(/\n/g, ' ; ').match(/(?:[^\s'";&|()]|'[^']*'|"(?:[^"\\]|\\.)*")+|;|&&|\|\||\||&|\(|\)/g) ?? [];
  const out = [[]];
  for (const token of tokens) {
    if (OPERATOR.test(token)) out.push([]);
    else out[out.length - 1].push(token.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g, (_, a, b) => a ?? b));
  }
  return out.filter((seg) => seg.length > 0);
}

/** The words after env assignments and wrappers such as `timeout 60`. */
function stripPrefix(seg) {
  let i = 0;
  while (i < seg.length) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[i])) i += 1;
    // `command -v pytest` and `command -V pytest` only look the name up.
    else if (seg[i] === 'command' && /^-[vV]$/.test(seg[i + 1] ?? '')) return [];
    else if (KEYWORDS.has(seg[i])) i += 1;
    else if (PREFIXES.has(basename(seg[i]))) {
      const valued = PREFIX_VALUED[basename(seg[i])] ?? [];
      i += 1;
      while (i < seg.length && (seg[i].startsWith('-') || /^\d+(?:\.\d+)?[smhd]?$/.test(seg[i]))) i += valued.includes(seg[i]) ? 2 : 1;
    } else break;
  }
  return seg.slice(i);
}

/** The words after the options of a launcher, so `uv run --package x pytest` gives `pytest`. */
function afterOptions(words) {
  let i = 0;
  while (i < words.length && words[i].startsWith('-')) i += VALUED.has(words[i]) ? 2 : 1;
  return words.slice(i);
}

/** The selection of `lw test` from the arguments of a runner: paths, with `modules/<m>` as `<m>`. */
function selection(args) {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith('-')) {
      if (VALUED.has(arg)) i += 1;
      continue;
    }
    if (out.length === 0 && ['run', 'watch', 'related', 'dev'].includes(arg)) continue;
    const path = arg.replace(/::.*$/, '');
    const module = /^(?:\.\/)?modules\/([^/]+)\/?$/.exec(path);
    out.push(module ? module[1] : path);
  }
  return out;
}

/** The runner that `words` starts and its arguments, or null. `label` grows with each launcher word. */
function runnerOf(words, label = []) {
  if (words.length === 0) return null;
  const [first, ...rest] = words;
  const exe = basename(first);
  if (SHELLS.has(exe)) {
    const flag = rest.findIndex((a) => /^-[a-z]*c$/.test(a));
    return flag >= 0 && rest[flag + 1] !== undefined ? scan(rest[flag + 1]) : null;
  }
  if (exe === 'vitest' || exe === 'pytest' || exe === 'py.test') return { runner: [...label, exe].join(' '), args: rest };
  if (/^python[\d.]*$/.test(exe)) {
    const at = rest.indexOf('-m');
    if (at >= 0 && rest[at + 1] === 'pytest') return { runner: [...label, exe, '-m', 'pytest'].join(' '), args: rest.slice(at + 2) };
    return null;
  }
  if (PACKAGE_RUNNERS.has(exe)) return runnerOf(afterOptions(rest), [...label, exe]);
  if (MANAGERS.has(exe)) {
    const words = afterOptions(rest);
    if (['run', 'exec', 'dlx'].includes(words[0])) return runnerOf(afterOptions(words.slice(1)), [...label, exe, words[0]]);
    if ((exe === 'pnpm' || exe === 'yarn') && ['vitest', 'pytest'].includes(words[0])) return runnerOf(words, [...label, exe]);
  }
  return null;
}

/** The first raw runner in a shell text, with its arguments, or null. */
function scan(text) {
  for (const seg of segments(text)) {
    const found = runnerOf(stripPrefix(seg));
    if (found) return found;
  }
  return null;
}

/** The runner that a command starts and the `lw test` command for the same paths, or null. */
export function replacement(command) {
  const found = scan(command);
  if (found === null) return null;
  return { runner: found.runner, suggestion: ['lw test', ...selection(found.args)].join(' ') };
}

/** The deny reason. `testCommand` is how this repository runs `lw test`. */
export function denyReason(found, testCommand) {
  const here =
    testCommand && testCommand !== 'lw test'
      ? ` This repository runs lw test as \`${testCommand}\`: \`${found.suggestion.replace(/^lw test/, testCommand)}\`.`
      : '';
  return (
    `\`${found.runner}\` runs tests without the tiers, guards, worker count and run record of lw test. ` +
    `Run \`${found.suggestion}\` instead.${here} The rule file .claude/rules/lw/testing.md says how tests run.`
  );
}

/** The command text of a tool input: a string, or the argument list of a Codex call. */
export function commandText(input) {
  const command = input?.command ?? input?.cmd;
  if (typeof command === 'string') return command;
  if (!Array.isArray(command)) return '';
  const flag = command.findIndex((a) => /^-[a-z]*c$/.test(a));
  if (SHELLS.has(basename(String(command[0]))) && flag > 0 && typeof command[flag + 1] === 'string') return command[flag + 1];
  return command.join(' ');
}

/**
 * `harness.testCommand` of the project, from `ah config get` of the agent-harness engine that is
 * installed with this hook (`<root>/.claude/agent-harness/`). Undefined when it has none.
 */
function testCommand() {
  const here = fileURLToPath(import.meta.url);
  const at = here.lastIndexOf(`${sep}.claude${sep}agent-harness${sep}`);
  if (at < 0) return undefined;
  const root = here.slice(0, at);
  const engine = join(root, '.claude', 'agent-harness', 'bin', 'ah');
  const done = spawnSync('python3', [engine, 'config', 'get', 'harness.testCommand'], { cwd: root, env: { ...process.env, AH_ROOT: root }, encoding: 'utf8' });
  if (done.error || done.status !== 0) {
    process.stderr.write(`test-runner-guard: cannot read harness.testCommand (${done.error?.message ?? done.stderr.trim()}); the deny names lw test\n`);
    return undefined;
  }
  return done.stdout.trim() || undefined;
}

function main() {
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, 'utf8'));
  } catch (error) {
    process.stderr.write(`test-runner-guard: the payload is not JSON (${error.message}); no verdict\n`);
    return;
  }
  if (payload?.tool_name !== 'Bash') return;
  const found = replacement(commandText(payload.tool_input));
  if (found === null) return;
  const reason = denyReason(found, testCommand());
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
