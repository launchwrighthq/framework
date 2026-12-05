import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { type HarnessCommandOptions, harnessCommand } from '../../src/index.mts';

/** The modules folder of the framework repo. */
export const MODULES_DIR = join(import.meta.dirname, '..', '..', '..', '..');

/** A git repository with a project-owned settings.json and AGENTS.md. */
export async function makeProject(): Promise<string> {
  const root = await tmpDir();
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  write(root, '.claude/settings.json', SETTINGS);
  write(root, 'AGENTS.md', '# Project rules\n\nKeep it simple.\n');
  return root;
}

export const SETTINGS = `{
  "permissions": {
    "allow": ["Bash(*)", "Edit(*)"]
  },
  "env": { "CLAUDE_CODE_STOP_HOOK_BLOCK_CAP": "20" }
}
`;

export function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

export function read(root: string, path: string): string {
  return readFileSync(join(root, path), 'utf8');
}

export interface Run {
  code: number;
  out: string[];
  err: string[];
}

export async function run(root: string, args: string[], extra: Partial<HarnessCommandOptions> = {}): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await harnessCommand.run(args, { cwd: root, out: (l) => out.push(l), err: (l) => err.push(l), ...extra });
  return { code, out, err };
}
