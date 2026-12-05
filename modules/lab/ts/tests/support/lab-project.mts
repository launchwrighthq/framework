// A project folder with a `lab/`, and a fake of the git facts that the lab services read.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import type { LabGit } from '../../src/services/git.mts';

/** File contents by repository path. An object is written as JSON. */
export type Files = Record<string, string | object>;

export async function writeFiles(root: string, files: Files): Promise<void> {
  for (const [path, value] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
  }
}

export async function labProject(files: Files = {}): Promise<string> {
  const root = await tmpDir();
  await writeFiles(root, files);
  return root;
}

export async function readJson(root: string, path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(root, path), 'utf8')) as Record<string, unknown>;
}

export function makeMeta(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Pricing',
    type: 'data',
    status: 'open',
    question: 'Which rule?',
    variants: [
      { id: 'current', name: 'Current' },
      { id: 'a', name: 'A' },
    ],
    ...overrides,
  };
}

export interface FakeGitFacts {
  /** The time of the newest commit by path, such as `lab/pricing`. */
  changes?: Record<string, string>;
  refs?: string[];
  tracked?: string[];
}

export function fakeGit(facts: FakeGitFacts = {}): LabGit & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    lastChange: async (_root, path) => facts.changes?.[path] ?? null,
    resolves: async (_root, ref) => {
      asked.push(ref);
      return (facts.refs ?? []).includes(ref);
    },
    tracked: async (_root, path) => (facts.tracked ?? []).filter((f) => f.startsWith(`${path}/`)),
  };
}
