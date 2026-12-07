// The lw-perf skill holds one section per hint id of the fix catalogue, headed `### <hint id>`, so
// each finding that `lw perf run` prints points at a fix the agent can read.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HINT_IDS } from '../../src/index.mts';

const SKILL = join(import.meta.dirname, '..', '..', '..', 'harness', 'skills', 'lw-perf', 'SKILL.md');

describe('lw-perf skill', () => {
  it('holds one section for each hint id and none for an unknown id', () => {
    const headings = [...readFileSync(SKILL, 'utf8').matchAll(/^### `([a-z-]+)`$/gm)].map((m) => m[1]);
    expect(headings).toEqual([...HINT_IDS]);
  });

  it('starts with front matter that names the skill and says when to use it', () => {
    const text = readFileSync(SKILL, 'utf8');
    expect(text).toMatch(/^---\nname: lw-perf\ndescription: Use when .+\n---\n/);
  });
});
