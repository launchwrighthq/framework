import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { doctorVerb, installCommand, instanceEndpoint, instanceStateDir, MACHINE_DEFAULTS, machineFile, type Platform, PLATFORMS, type TailnetInstance } from '../../../src/index.mts';
import { type FakeTailnetDeps, fakeTailnetDeps, NO_DAEMON } from '../../../src/testing/index.mts';
import { FakeTailnet } from '../../support/tailnet.mts';

/** Runs `doctor` on `platform` with no process and no daemon, for the instance `web` of a project, or for the machine. */
async function doctor(platform: Platform, arrange: (fake: FakeTailnetDeps, tailnetDir: string) => Promise<void> = async () => undefined, instances: readonly TailnetInstance[] | 'machine' = [{ name: 'web', broker: false }]) {
  const dir = await tmpDir();
  const tailnetDir = join(dir, 'tailnet');
  const fake = fakeTailnetDeps(join(dir, 'machine'), { platform });
  fake.deps.tools = () => NO_DAEMON;
  await arrange(fake, tailnetDir);
  const out: string[] = [];
  const scope = instances === 'machine' ? {} : { instances };
  const code = await doctorVerb({ ...fake.deps, command: 'lw dev tailnet', driver: { tailnetDir }, ...scope, out: (l) => out.push(l), err: () => undefined });
  return { code, out, tailnetDir };
}

/** The instance `web` with a state folder, so its check passes. */
async function ready(fake: FakeTailnetDeps, tailnetDir: string): Promise<void> {
  await mkdir(instanceStateDir(fake.deps.host.platform, tailnetDir, 'web'), { recursive: true });
}

/** The suffix that `FakeTailnet` gives each node, and a suffix of another tailnet. */
const FAKE_SUFFIX = 'tailnet.test';
const TAILNET = 'example-tailnet.ts.net';

/** Gives the deps a fake tailnet where the daemon of `name` answers with a running node. */
function onFakeTailnet(fake: FakeTailnetDeps, tailnetDir: string, name: string): void {
  const tools = new FakeTailnet();
  tools.node(instanceEndpoint('linux', tailnetDir, name, MACHINE_DEFAULTS.pipePrefix), { answers: true, state: 'Running', hostname: `${name}-bench` });
  fake.deps.tools = () => tools;
}

describe('doctorVerb', () => {
  it.each(PLATFORMS)('names the install command of %s for a binary that does not start', async (platform) => {
    const { code, out } = await doctor(platform, async (fake) => {
      fake.answers.run = async (file) => {
        throw Object.assign(new Error(`spawn ${file} ENOENT`), { code: 'ENOENT' });
      };
    });
    expect(code).toBe(1);
    expect(out.filter((line) => line.includes('did not start'))).toEqual([
      `fail  tailscale did not start: spawn tailscale ENOENT. Install it with "${installCommand(platform)}", or set tunnel.drivers.tailscale.binary to its path.`,
      `fail  tailscaled did not start: spawn tailscaled ENOENT. Install it with "${installCommand(platform)}", or set tunnel.drivers.tailscale.daemonBinary to its path.`,
    ]);
  });

  it('names PATH for a binary that does not start on a machine with no project', async () => {
    const { out } = await doctor(
      'linux',
      async (fake) => {
        fake.answers.run = async (file) => {
          throw Object.assign(new Error(`spawn ${file} ENOENT`), { code: 'ENOENT' });
        };
      },
      'machine',
    );
    expect(out.filter((line) => line.includes('tailscale did not start'))).toEqual([`fail  tailscale did not start: spawn tailscale ENOENT. Install it with "${installCommand('linux')}", or put it on PATH.`]);
  });

  it.each(PLATFORMS)('names the key and the line of an unknown machine key on %s', async (platform) => {
    const { code, out } = await doctor(platform, async (fake) => {
      fake.files[machineFile(fake.deps.host)] = 'machine = "bench"\nlogin = "x"\n';
    });
    expect(code).toBe(1);
    const failed = out.filter((line) => line.includes('unknown key'));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toContain('unknown key "login" on line 2');
    expect(failed[0]).toMatch(/ Correct .+tailnet\.toml\.$/);
  });

  it.each(PLATFORMS)('names the add command for an instance with no state folder on %s', async (platform) => {
    const { code, out } = await doctor(platform);
    expect(code).toBe(1);
    const failed = out.filter((line) => line.startsWith('fail'));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatch(/^fail {2}instance web has no state folder at .+\. Run "lw dev tailnet add web"\.$/);
  });

  it('prints skip for a key file on win32, where no file mode is read', async () => {
    // A mode of 0644 fails on Linux. On Windows the mode means nothing, so the line neither passes nor fails.
    const key = join(await tmpDir(), 'tailnet-authkey');
    await writeFile(key, 'fixture-auth-key\n', { mode: 0o644 });
    // The instance line fails: a win32 state folder path cannot exist on this Linux machine.
    const { out } = await doctor('win32', async (fake) => {
      fake.files[machineFile(fake.deps.host)] = `authKeyFile = ${JSON.stringify(key)}\n`;
    });
    expect(out.filter((line) => line.includes('auth key file'))).toEqual([`skip  the auth key file ${key}: its access is not checked on Windows; keep it under your user profile`]);
  });

  it('passes with both binaries, no machine file and a joined instance', async () => {
    const { code, out } = await doctor('linux', ready);
    expect(code).toBe(0);
    expect(out.slice(0, 3)).toEqual(['ok    platform linux', 'ok    tailscale 1.90.0', 'ok    tailscaled 1.90.0']);
    expect(out.at(-1)).toBe('ok    instance web: its daemon is stopped, and lw dev starts it');
  });

  it('checks each instance of the machine when no project names one', async () => {
    const { code, out } = await doctor('linux', ready, 'machine');
    expect(code).toBe(0);
    expect(out.at(-1)).toBe('ok    instance web: its daemon is stopped, and a tunnel open starts it');
  });

  it('warns and names setup when the machine file names no tailnet', async () => {
    const { code, out } = await doctor('linux', ready);
    expect(code).toBe(0);
    expect(out).toContain('warn  the machine file names no tailnet, so no command checks the tailnet of an instance. Run "lw dev tailnet setup": it writes the tailnet of the instances.');
  });

  it('fails an instance of another tailnet and prints the suffix of each instance', async () => {
    const { code, out } = await doctor('linux', async (fake, tailnetDir) => {
      await ready(fake, tailnetDir);
      fake.files[machineFile(fake.deps.host)] = `tailnet = "${TAILNET}"\n`;
      onFakeTailnet(fake, tailnetDir, 'web');
    });
    expect(code).toBe(1);
    expect(out).toContain(`ok    the machine file names the tailnet ${TAILNET}`);
    expect(out.at(-1)).toBe(
      `fail  instance web runs as web-bench.${FAKE_SUFFIX} on the tailnet ${FAKE_SUFFIX}, and the machine file names the tailnet ${TAILNET} (tunnel.tailnet.other). Run "lw dev tailnet remove web", then "lw dev tailnet add web".`,
    );
  });

  it('passes an instance on the tailnet that the machine file names', async () => {
    const { code, out } = await doctor('linux', async (fake, tailnetDir) => {
      await ready(fake, tailnetDir);
      fake.files[machineFile(fake.deps.host)] = `tailnet = "${FAKE_SUFFIX}"\n`;
      onFakeTailnet(fake, tailnetDir, 'web');
    });
    expect(code).toBe(0);
    expect(out.at(-1)).toBe(`ok    instance web runs as web-bench.${FAKE_SUFFIX} on the tailnet ${FAKE_SUFFIX}`);
  });
});
