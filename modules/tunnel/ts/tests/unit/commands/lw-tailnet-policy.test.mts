import { mkdir, writeFile } from 'node:fs/promises';
import { join, posix, win32 } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { lwTailnet, TAILNET_COMMANDS } from '../../../src/commands/lw-tailnet.mts';
import { policyCommand } from '../../../src/commands/lw-tailnet-policy.mts';
import { MACHINE_DEFAULTS, type Platform, type PolicyReport, policyVerb, type Tailnet } from '../../../src/index.mts';
import { fakeTailnetDeps, NO_DAEMON } from '../../../src/testing/index.mts';
import { HOST } from '../../support/drivers.mts';
import { hostMode } from '../../support/file-mode.mts';
import { policyReplay } from '../../support/policy-replay.mts';
import { rejection } from '../../support/stubs.mts';

/** The fixture secret of the recordings, and the access token that their token answer gives. */
const SECRET = 'tskey-client-kFIXTURE-notARealSecret0123';
const TOKEN = 'tskey-api-kFIXTURE-notARealToken4567';
const ACL = 'https://api.tailscale.com/api/v2/tailnet/-/acl';

/**
 * `lw-tailnet policy` on a fake `platform` machine with the credential file at `mode`, or none,
 * and the recording `fixture`. The default is this host, whose file system can hold a private file.
 */
async function machine(fixture: string, mode: number | null = 0o600, platform: Platform = HOST.platform) {
  const dir = await tmpDir();
  const machineDir = join(dir, 'machine');
  const fake = fakeTailnetDeps(machineDir, { platform, env: { DEV_TAILNET_DIR: join(dir, 'tailnet') } });
  fake.deps.tools = () => NO_DAEMON;
  const credentialFile = (platform === 'win32' ? win32 : posix).join(machineDir, MACHINE_DEFAULTS.policyCredentialFile);
  if (mode !== null) {
    await mkdir(machineDir, { recursive: true });
    await writeFile(credentialFile, `${SECRET}\n`, { mode });
  }
  const replay = policyReplay(fixture);
  const out: string[] = [];
  const err: string[] = [];
  const t: Tailnet = { ...fake.deps, command: 'lw-tailnet', out: (l) => out.push(l), err: (l) => err.push(l) };
  const run = (...argv: string[]): Promise<number> =>
    lwTailnet(['policy', ...argv], { out: (l) => out.push(l), err: (l) => err.push(l), deps: fake.deps, commands: { ...TAILNET_COMMANDS, policy: policyCommand(replay) } });
  const printed = (): string => [...out, ...err].join('\n');
  return { run, t, out, err, replay, credentialFile, printed };
}

/** The message, the context and each cause of an error, as one text. */
function errorText(error: Error & { context?: unknown }): string {
  const parts: string[] = [];
  for (let e: unknown = error; e instanceof Error; e = e.cause) parts.push(e.message, JSON.stringify((e as { context?: unknown }).context ?? {}));
  return parts.join('\n');
}

describe('lw-tailnet policy', () => {
  it('validates and writes the dev policy over a dev-only live policy and prints its hash', async () => {
    const m = await machine('policy-dev-only');
    expect(await m.run('--apply')).toBe(0);
    expect(m.replay.sent.map((s) => `${s.method} ${s.url}`)).toEqual([
      'POST https://api.tailscale.com/api/v2/oauth/token',
      `GET ${ACL}`,
      `POST ${ACL}/validate`,
      `POST ${ACL}`,
    ]);
    expect(m.out.at(-1)).toBe('wrote the dev policy: hash a1b2c3d4e5f60718293a4b5c6d7e8f90');
    expect(m.out).toContain('- acls {"action":"accept","dst":["*:*"],"src":["*"]}');
    expect(m.out).toContain('+ tagOwners tag:dev: ["autogroup:member"]');
    expect(m.printed()).not.toContain(SECRET);
    expect(m.printed()).not.toContain(TOKEN);
  });

  it('prints the dev policy and the difference without --apply and sends no write', async () => {
    const m = await machine('policy-dev-only');
    expect(await m.run()).toBe(0);
    expect(m.replay.sent.map((s) => `${s.method} ${s.url}`)).toEqual(['POST https://api.tailscale.com/api/v2/oauth/token', `GET ${ACL}`]);
    expect(m.err[0]).toBe('the dev policy for the tags of the machine file:');
    expect(JSON.parse(m.out[0]!)).toEqual({
      tagOwners: { 'tag:dev': ['autogroup:member'], 'tag:dev-broker': ['autogroup:member'], 'tag:dev-gpu': ['autogroup:member'] },
      grants: [
        { src: ['autogroup:member'], dst: ['tag:dev', 'tag:dev-broker'], ip: ['*'] },
        { src: ['tag:dev-gpu'], dst: ['tag:dev-broker'], ip: ['tcp:443', 'tcp:8443', 'tcp:10000'] },
      ],
    });
    expect(m.err.at(-1)).toBe('the live policy holds only dev items: "lw-tailnet policy --apply" writes the dev policy');
  });

  it('prints the policy, the difference and the verdict as JSON with --json', async () => {
    const m = await machine('policy-dev-only');
    expect(await m.run('--json')).toBe(0);
    const report = JSON.parse(m.out.join('\n')) as PolicyReport;
    expect(report.verdict).toBe('dev-only');
    expect(report.written).toBeNull();
    expect(report.foreign).toEqual([]);
    expect(report.difference.filter((d) => d.change === '-').map((d) => d.section)).toEqual(['acls', 'ssh']);
  });

  it('refuses a live policy with foreign items with tunnel.tailnet.policy.foreign and sends no write', async () => {
    const m = await machine('policy-foreign');
    expect(await m.run('--apply')).toBe(1);
    expect(m.replay.sent.map((s) => s.method)).toEqual(['POST', 'GET']);
    const line = m.err.at(-1)!;
    expect(line).toMatch(/^lw-tailnet policy: tunnel\.tailnet\.policy\.foreign: /);
    for (const item of ['groups group:ops', 'hosts db', 'tagOwners tag:prod', 'ssh {"action":"accept"', 'acls {"action":"accept","dst":["tag:prod:22","db:5432"]']) expect(line).toContain(item);
    expect(line).not.toContain('tag:dev:*');
    expect(m.printed()).not.toContain(SECRET);
  });

  it('lists the foreign items without --apply and exits 0', async () => {
    const m = await machine('policy-foreign');
    expect(await m.run()).toBe(0);
    expect(m.out.filter((l) => l.startsWith('foreign '))).toHaveLength(5);
    expect(m.printed()).not.toContain(SECRET);
  });

  it('fails with tunnel.tailnet.policy.credential naming the key and the console page without the file', async () => {
    const m = await machine('policy-dev-only', null);
    expect(await m.run('--apply')).toBe(1);
    expect(m.err.at(-1)).toContain(`lw-tailnet policy: tunnel.tailnet.policy.credential: The policy credential file ${m.credentialFile} does not exist.`);
    expect(m.err.at(-1)).toContain('policyCredentialFile');
    expect(m.err.at(-1)).toContain('(Settings, Trust credentials)');
    expect(m.replay.sent).toEqual([]);
  });

  it('fails with tunnel.tailnet.policy.credential for a file that the group can read', async () => {
    const m = await machine('policy-dev-only', 0o640, 'linux');
    expect(await m.run()).toBe(1);
    expect(m.err.at(-1)).toContain(`has mode 0${hostMode(0o640).toString(8)}. Run chmod 600 ${m.credentialFile}.`);
    expect(m.replay.sent).toEqual([]);
  });

  it('keeps the secret out of every error of the foreign and the refused-token case', async () => {
    const foreign = await machine('policy-foreign');
    const refused = await machine('policy-token-refused');
    const errors = [
      await rejection(policyVerb(foreign.t, { apply: true, format: 'json', fetch: foreign.replay })),
      await rejection(policyVerb(refused.t, { apply: true, format: 'text', fetch: refused.replay })),
    ];
    expect(errors.map((e) => (e as { code?: string }).code)).toEqual(['tunnel.tailnet.policy.foreign', 'tunnel.tailnet.policy.auth']);
    for (const e of errors) expect(errorText(e)).not.toContain(SECRET);
    expect(refused.printed()).not.toContain(SECRET);
  });
});
