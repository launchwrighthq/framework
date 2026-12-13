// A small copy of the framework layout in a temp folder: the pnpm and uv workspaces, the CLI, three
// modules, the playground AI app and a git repository on branch main.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';

export interface FrameworkRepo {
  root: string;
  git: (...args: string[]) => string;
  read: (file: string) => string;
  write: (files: Record<string, string>) => void;
  /** Writes the files, then commits every change with `message`. */
  commit: (message: string, files?: Record<string, string>) => void;
}

const pkg = (name: string, version: string): string => `${JSON.stringify({ name, version, type: 'module' }, null, 2)}\n`;
const pyproject = (name: string, version: string, extra = ''): string => `[project]\nname = "${name}"\nversion = "${version}"\n${extra}`;

/**
 * The files of the layout with the CLI copy and the observe version module at `version`, and every
 * pyproject and manifest that the pack stamps at `0.0.0`. `VERSION` is left out when
 * `withVersionFile` is false.
 */
export function frameworkFiles(version: string, withVersionFile = true): Record<string, string> {
  return {
    ...(withVersionFile ? { VERSION: `${version}\n` } : {}),
    'CHANGELOG.md': '# Changelog\n',
    'package.json': `${JSON.stringify({ name: '@demo/root', private: true }, null, 2)}\n`,
    'pnpm-workspace.yaml': 'packages:\n  - cli\n  - modules/*/ts\n  - tools\n  - playground\n  - playground/apps/*\n',
    'pyproject.toml': pyproject('demo-workspace', '0.0.0', '\n[tool.uv.workspace]\nmembers = ["modules/*/py", "playground/apps/ai"]\n'),
    'modules/kernel/CHANGELOG.md': '# Changelog of `kernel`\n',
    'modules/kernel/module.toml': 'name = "kernel"\n',
    'cli/package.json': pkg('@demo/cli', version),
    'modules/kernel/ts/package.json': pkg('@demo/kernel', '0.0.0'),
    'modules/kernel/py/pyproject.toml': pyproject('demo-kernel', '0.0.0'),
    'modules/http/CHANGELOG.md': '# Changelog of `http`\n',
    'modules/http/module.toml': 'name = "http"\n',
    'modules/http/ts/package.json': pkg('@demo/http', '0.0.0'),
    'modules/observe/py/pyproject.toml': pyproject('demo-observe', '0.0.0'),
    'modules/observe/py/src/launchwright/observe/services/package.py': `"""The version."""\n\nPACKAGE_VERSION = "${version}"\n`,
    'tools/package.json': pkg('@demo/tools', '0.0.0'),
    'playground/package.json': `${JSON.stringify({ name: '@demo/playground', private: true }, null, 2)}\n`,
    'playground/apps/ai/pyproject.toml': pyproject('demo-playground-ai', '0.1.0'),
  };
}

/** A new git repository of the layout, with one commit `chore: start` of `files`. */
export async function frameworkRepo(files: Record<string, string>): Promise<FrameworkRepo> {
  const root = await tmpDir();
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const write = (more: Record<string, string>): void => {
    for (const [file, text] of Object.entries(more)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
  };
  const commit = (message: string, more: Record<string, string> = {}): void => {
    write(more);
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', message);
  };
  git('init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['tag.gpgsign', 'false'],
    ['core.hooksPath', '/dev/null'],
  ] as const) git('config', key, value);
  commit('chore: start', files);
  return { root, git, read: (file) => readFileSync(join(root, file), 'utf8'), write, commit };
}
