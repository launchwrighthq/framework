#!/usr/bin/env node
// Runs `lw test lint <file>` after an edit of a file under `tests/` and sends the findings back
// to the agent at once (spec 2.15 layer 4). A finding comes back as a PostToolUse block, which
// the client gives to the agent. A lint run that cannot finish is a hook error on stderr.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CODE = /\.(?:mts|ts|tsx|py)$/;

/**
 * True for a TS or Python file of the project at `root` under a `tests/` folder, outside
 * `node_modules` and `fixtures/`. The path counts from the root, so a root inside a folder named
 * `tests` does not make every file a test.
 */
export function lintTarget(file, root) {
  const rel = relative(root, file);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return false;
  const parts = rel.split(/[\\/]/);
  return CODE.test(file) && parts.includes('tests') && !parts.includes('node_modules') && !parts.includes('fixtures');
}

/**
 * The argument list of the lint run: `<testCommand> lint <file>`. A command that starts with `lw`
 * runs the `lw` that the project installed, when there is one.
 */
export function lintArgv(testCommand, root, file, exists = existsSync) {
  const words = testCommand.trim().split(/\s+/);
  const local = join(root, 'node_modules', '.bin', 'lw');
  if (words[0] === 'lw' && exists(local)) words[0] = local;
  return [...words, 'lint', file];
}

/** What the hook prints and its exit code for one finished lint run. */
export function answer({ file, command, status, stdout, stderr }) {
  if (status === 0) return { stdout: '', stderr: '', code: 0 };
  if (status === 1) {
    const reason = `lw test lint found problems in ${file}. Fix each one now; the message names the fix.\n${stdout.trim()}`;
    return { stdout: JSON.stringify({ decision: 'block', reason }), stderr: '', code: 0 };
  }
  const detail = (stderr.trim() || stdout.trim()).split('\n').slice(-20).join('\n');
  return { stdout: '', stderr: `test-lint: \`${command}\` exited ${String(status)}: ${detail}\n`, code: 1 };
}

/**
 * `harness.testCommand` of the project, from `ah config get` of the agent-harness engine that is
 * installed with this hook (`<root>/.claude/agent-harness/`). `lw test` when it has none.
 */
function testCommand() {
  const here = fileURLToPath(import.meta.url);
  const at = here.lastIndexOf(`${sep}.claude${sep}agent-harness${sep}`);
  if (at < 0) return 'lw test';
  const root = here.slice(0, at);
  const engine = join(root, '.claude', 'agent-harness', 'bin', 'ah');
  const done = spawnSync('python3', [engine, 'config', 'get', 'harness.testCommand'], { cwd: root, env: { ...process.env, AH_ROOT: root }, encoding: 'utf8' });
  if (done.error || done.status !== 0) {
    process.stderr.write(`test-lint: cannot read harness.testCommand (${done.error?.message ?? done.stderr.trim()}); running lw test\n`);
    return 'lw test';
  }
  return done.stdout.trim() || 'lw test';
}

function main() {
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, 'utf8'));
  } catch (error) {
    process.stderr.write(`test-lint: the payload is not JSON (${error.message}); no lint run\n`);
    return 0;
  }
  const root = process.env.LW_PROJECT_DIR || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const raw = payload?.tool_input?.file_path;
  if (typeof raw !== 'string' || raw === '') return 0;
  const file = isAbsolute(raw) ? raw : resolve(String(payload.cwd || root), raw);
  if (!lintTarget(file, root) || !existsSync(file)) return 0;
  const [cmd, ...args] = lintArgv(testCommand(), root, file);
  const command = [cmd, ...args].join(' ');
  const done = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', timeout: 55_000, maxBuffer: 16 * 1024 * 1024 });
  if (done.error) {
    process.stderr.write(`test-lint: cannot run \`${command}\`: ${done.error.message}\n`);
    return 1;
  }
  const result = answer({ file, command, status: done.status, stdout: done.stdout, stderr: done.stderr });
  if (result.stdout) process.stdout.write(`${result.stdout}\n`);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.code;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
