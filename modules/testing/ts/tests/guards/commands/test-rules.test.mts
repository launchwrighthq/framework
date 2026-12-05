import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FRAMEWORK_HARNESS, FRAMEWORK_TEST_CONFIG } from '../../../../../../tools/repo/framework-config.mts';
import rules from '../../../src/commands/test-rules.mts';

const SYNCED = new URL('../../../../../../.claude/rules/lw/testing.md', import.meta.url);

describe('lw test rules', () => {
  it('prints the rule file that the framework harness wrote, byte for byte', async () => {
    const out: string[] = [];
    const config = { ...FRAMEWORK_TEST_CONFIG, harness: FRAMEWORK_HARNESS };
    expect(await rules.run([], { cwd: '/nowhere', out: (l) => out.push(l), err: () => undefined, config, env: {} })).toBe(0);
    expect(`${out.join('\n')}\n`).toBe(readFileSync(SYNCED, 'utf8'));
  });
});
