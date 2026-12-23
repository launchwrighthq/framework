import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

describe.each(['lw-docs', 'lw-verify'])('%s skill', (skill) => {
  it('installs in the framework repo', () => {
    expect(existsSync(join(ROOT, '.claude/skills', skill, 'SKILL.md'))).toBe(true);
  });
  it('stays out of the playground', () => {
    expect(existsSync(join(ROOT, 'playground/.claude/skills', skill))).toBe(false);
  });
});
