import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { engineSections, qaCommand } from '../../../src/commands/qa.command.mts';

async function run(args: string[], config: Record<string, unknown> = {}): Promise<{ code: number; err: string[] }> {
  const err: string[] = [];
  const code = await qaCommand.run(args, { cwd: await tmpDir(), env: 'local', config, out: () => undefined, err: (l) => void err.push(l) });
  return { code, err };
}

describe('qaCommand', () => {
  it('lists the library subcommands and the device, intake and ssr subcommands in its usage', async () => {
    const { code, err } = await run(['--help']);
    expect(code).toBe(2);
    const subs = err.slice(1).map((l) => l.trim().split(/\s+/)[0]);
    expect(subs).toEqual(expect.arrayContaining(['session', 'report', 'world', 'states', 'device', 'intake', 'ssr']));
  });

  it('runs lw qa ssr from the framework extension with module qa alone', async () => {
    const { code, err } = await run(['ssr', '--nope'], { qa: {} });
    expect(code).toBe(2);
    expect(err[0]).toMatch(/^lw qa ssr: .*'--nope'/);
    expect(err[1]).toMatch(/^usage: lw qa ssr/);
  });

  it('runs a library subcommand when an older config still names qa-device and qa-intake', async () => {
    const { code, err } = await run(['nope'], { qa: {}, 'qa-device': {}, 'qa-intake': {} });
    expect(code).toBe(2);
    expect(err[0]).toContain('unknown subcommand nope');
  });

  it('runs lw qa device from the library with module qa alone', async () => {
    const { code, err } = await run(['device'], { qa: {} });
    expect(code).toBe(2);
    expect(err.join('\n')).toContain('usage: lw qa device');
  });
});

describe('engineSections', () => {
  it('drops the sections qa-device and qa-intake and keeps every other section', () => {
    expect(engineSections({ qa: { reportDir: 'r' }, 'qa-device': {}, 'qa-intake': {}, 'qa-extra': { a: 1 } })).toEqual({ qa: { reportDir: 'r' }, 'qa-extra': { a: 1 } });
  });
});
