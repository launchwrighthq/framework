import { describe, expect, it } from 'vitest';
import gcDefault, { gcCommand } from '../../../src/commands/test-gc.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

describe('lw test gc', () => {
  it('exports the gc subcommand by default', () => {
    expect(gcDefault.name).toBe('gc');
  });

  it('exits 2 with the usage for an argument', async () => {
    const err: string[] = [];
    const command = gcCommand({ root: await tmpDir(), err: (l) => err.push(l) });
    expect(await command.run(['all'])).toBe(2);
    expect(err.join('\n')).toContain('lw test gc');
  });
});
