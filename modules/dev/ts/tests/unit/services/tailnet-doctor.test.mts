import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { instanceStateDir, type Platform, PLATFORMS } from '@launchwrighthq/tunnel';
import { describe, expect, it } from 'vitest';
import { tailnetCommands } from '../../../src/commands/tailnet.command.mts';
import { installCommand } from '../../../src/services/tailnet-doctor.mts';
import { machineFile } from '../../../src/services/tailnet-machine.mts';
import { type FakeTailnet, fakeTailnet, NO_DAEMON } from '../../support/tailnet.mts';
import { tempDir, testProject } from '../../support/project.mts';

/** A project with one surface on the instance `web`, and the instances in `tailnetDir`. */
function project(tailnetDir: string) {
  return {
    dev: { project: 'fixture', surfaces: { web: { cmd: 'node web.mjs', tunnel: 'always', tunnelInstance: 'web' } } },
    tunnel: { default: 'fake', drivers: { tailscale: { tailnetDir } } },
  };
}

/** Runs `lw dev tailnet doctor` on `platform` with no process and no daemon. */
async function doctor(platform: Platform, arrange: (fake: FakeTailnet, tailnetDir: string) => Promise<void> = async () => undefined) {
  const t = await testProject();
  const tailnetDir = join(await tempDir(), 'tailnet');
  const fake = fakeTailnet(t.configDir, { platform });
  fake.deps.tools = () => NO_DAEMON;
  await arrange(fake, tailnetDir);
  const spec = tailnetCommands(async () => t.ctx({ config: project(tailnetDir) }), () => fake.deps).find((c) => c.name === 'dev tailnet doctor')!;
  return { code: await spec.run([], {}), out: t.lines.out, tailnetDir };
}

/** The instance `web` with a state folder, so its check passes. */
async function ready(fake: FakeTailnet, tailnetDir: string): Promise<void> {
  await mkdir(instanceStateDir(fake.deps.host.platform, tailnetDir, 'web'), { recursive: true });
}

describe('lw dev tailnet doctor', () => {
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

  it('prints skip for a key file on win32, where lw reads no file mode', async () => {
    // A mode of 0644 fails on Linux. On Windows the mode means nothing, so the line neither passes nor fails.
    const key = join(await tempDir(), 'tailnet-authkey');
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
});
