import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { lwTailnet, TAILNET_COMMANDS, type TailnetCommand, tailnetHelp } from '../../../src/commands/lw-tailnet.mts';
import { fakeTailnetDeps, NO_DAEMON } from '../../../src/testing/index.mts';

/** `lw-tailnet` on a fake machine with no process, no daemon and no project. */
async function machine(commands?: Record<string, TailnetCommand>) {
  const dir = await tmpDir();
  const fake = fakeTailnetDeps(join(dir, 'machine'), { env: { DEV_TAILNET_DIR: join(dir, 'tailnet') } });
  fake.deps.tools = () => NO_DAEMON;
  const out: string[] = [];
  const err: string[] = [];
  const run = (...argv: string[]): Promise<number> => lwTailnet(argv, { out: (l) => out.push(l), err: (l) => err.push(l), deps: fake.deps, ...(commands === undefined ? {} : { commands }) });
  return { run, out, err };
}

describe('lwTailnet', () => {
  it('prints the help with each verb on --help and exits 0', async () => {
    const m = await machine();
    expect(await m.run('--help')).toBe(0);
    expect(m.out).toEqual(tailnetHelp());
    expect(Object.keys(TAILNET_COMMANDS)).toEqual(['setup', 'add', 'remove', 'status', 'doctor', 'local', 'lan', 'serve', 'policy', 'skill']);
  });

  it('prints the help on stderr and exits 2 with no verb', async () => {
    const m = await machine();
    expect(await m.run()).toBe(2);
    expect(m.err[0]).toBe('usage: lw-tailnet <verb> [arguments]');
  });

  it('exits 2 for an unknown verb and lists the verbs', async () => {
    const m = await machine();
    expect(await m.run('join', 'web')).toBe(2);
    expect(m.err).toEqual(['lw-tailnet: unknown verb join. Verbs: setup, add, remove, status, doctor, local, lan, serve, policy, skill.']);
  });

  it('exits 2 for add with no instance and names the form', async () => {
    const m = await machine();
    expect(await m.run('add')).toBe(2);
    expect(m.err).toEqual(['lw-tailnet add: usage: lw-tailnet add <instance> [<instance> ...]']);
  });

  it('exits 2 for an unknown flag and names the form of the verb', async () => {
    const m = await machine();
    expect(await m.run('status', '--yaml')).toBe(2);
    expect(m.err.at(-1)).toMatch(/^lw-tailnet status: .*yaml.* usage: lw-tailnet status \[<instance>\] \[--json\]$/);
  });

  it('runs status and doctor with the machine defaults and no project', async () => {
    const m = await machine();
    expect(await m.run('status')).toBe(0);
    expect(m.out.slice(-3)).toEqual(['local access off', 'LAN access off', 'no instances']);
    m.out.length = 0;
    expect(await m.run('doctor')).toBe(0);
    expect(m.out.slice(0, 3)).toEqual(['ok    platform linux', 'ok    tailscale 1.90.0', 'ok    tailscaled 1.90.0']);
    expect(m.out.filter((line) => line.startsWith('fail'))).toEqual([]);
  });

  it('runs a verb that another file adds to the table, with its flags', async () => {
    const seen: string[] = [];
    const extra: TailnetCommand = {
      usage: '[--apply]',
      summary: 'A verb of another file',
      switches: ['apply'],
      run: async (t, a) => {
        seen.push(`${t.command} ${a.switches.has('apply')}`);
        return 0;
      },
    };
    const m = await machine({ ...TAILNET_COMMANDS, policy: extra });
    expect(await m.run('policy', '--apply')).toBe(0);
    expect(seen).toEqual(['lw-tailnet true']);
  });
});
