import { describe, expect, it } from 'vitest';
import rules from '../../../src/commands/test-rules.mts';
import type { TestCommandOptions } from '../../../src/commands/test.command.mts';
import { TIMEOUTS } from '../../../src/services/timeouts.mts';

function io(config: Record<string, unknown> = {}): { opts: TestCommandOptions; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, opts: { cwd: '/nowhere', out: (l) => out.push(l), err: (l) => err.push(l), config, env: {} } };
}

describe('lw test rules', () => {
  it('prints the rule file with the paths it covers and every preset value', async () => {
    const t = io();
    expect(await rules.run([], t.opts)).toBe(0);
    const text = t.out.join('\n');
    expect(text.startsWith('---\npaths:\n  - "**/tests/**"\n  - "**/testing/**"\n---\n# Tests\n')).toBe(true);
    expect(text).toContain(`Vitest stops a hung test after ${TIMEOUTS.vitest.test} s and a hung hook after ${TIMEOUTS.vitest.hook} s.`);
    expect(text).toContain('| `contract` | `tests/contract/` |');
    expect(text).toContain('`lw-test/no-real-sleep`');
    expect(text).not.toContain('{{lw:');
  });

  it('names the lw test command of the harness config', async () => {
    const plain = io();
    expect(await rules.run([], plain.opts)).toBe(0);
    expect(plain.out).toContain('- Run tests with `lw test`. It runs `devbox verify`, which selects the tests that');
    const framework = io({ harness: { testCommand: 'pnpm lw-test' } });
    expect(await rules.run([], framework.opts)).toBe(0);
    expect(framework.out).toContain('- Run tests with `pnpm lw-test`. It runs `devbox verify`, which selects the tests that');
  });

  it('refuses any argument after rules', async () => {
    const t = io();
    expect(await rules.run(['x'], t.opts)).toBe(2);
    expect(t.err).toEqual(['usage: lw test rules']);
  });
});
