// The lw-brand skill text passes the anti-slop lint of agent-harness (`ah lint`).
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { AGENT_HARNESS_DIR } from '@launchwrighthq/harness';
import { describe, expect, it } from 'vitest';
import { SKILL_DIR } from '../../support/paths.mts';

describe('the lw-brand skill', () => {
  it('passes the anti-slop lint of agent-harness', () => {
    const files = ['SKILL.md', 'brief-template.md', 'prompts.md', 'book-template.md'].map((f) => join(SKILL_DIR, f));
    const done = spawnSync('python3', [join(AGENT_HARNESS_DIR, 'bin', 'ah'), 'lint', ...files], { encoding: 'utf8' });
    expect({ status: done.status, out: done.stdout, err: done.stderr }).toEqual({ status: 0, out: '', err: '' });
  });
});
