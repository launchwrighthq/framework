// `lw edge tokens` over recorded Cloudflare exchanges: the value goes to standard output only.
import { describe, expect, it } from 'vitest';
import { EdgeManager, edgeConfig } from '../../../src/index.mts';
import { readReplayFile, replayFetch } from '../../../src/testing/index.mts';
import { run } from '../../support/command.mts';
import { CLOUDFLARE, recorded } from '../../support/providers.mts';

const file = readReplayFile(recorded('cloudflare', 'tokens'));

function manager(name: string) {
  const replay = replayFetch(file.cases[name] ?? [], name);
  return { replay, edge: new EdgeManager(edgeConfig.parse({ providers: { cloudflare: CLOUDFLARE } }), undefined, { fetch: replay.fetch }) };
}

describe('lw edge tokens', () => {
  it('creates a token with account and zone policies and writes only the value to standard output', async () => {
    const { replay, edge } = manager('create');
    const r = await run(['tokens', 'create', 'deploy', '--permission', 'Workers Scripts Write', '--permission', 'DNS Write'], '/tmp', edge);
    expect(r.code).toBe(0);
    expect(r.out).toEqual(['test-new-token-value']);
    expect(r.err).toEqual(['created token ed17574386854bf78a67040be0a770b0 "deploy"; the value went to standard output']);
    expect(r.err.join('\n')).not.toContain('test-new-token-value');
    replay.assertDone();
  });

  it('takes the token name after its flags and a flag in the --name=value form', async () => {
    const { replay, edge } = manager('create');
    const r = await run(['tokens', 'create', '--permission', 'Workers Scripts Write', '--permission=DNS Write', 'deploy'], '/tmp', edge);
    expect(r.code).toBe(0);
    expect(r.out).toEqual(['test-new-token-value']);
    replay.assertDone();
  });

  it.each([
    [['tokens', 'roll', 'deploy', '--nope'], /^lw edge: Unknown option '--nope'/],
    [['tokens', 'list', '--permission', 'DNS Write'], /^lw edge: Unknown option '--permission'/],
    [['tokens', 'create', '--permission', 'DNS Write'], /^lw edge: tokens create needs a token name or id$/],
    [['tokens', 'delete', 'deploy', 'ci'], /^lw edge: unknown argument ci$/],
  ])('refuses %j with the kernel usage error and exit 2', async (args, message) => {
    const { edge } = manager('list');
    const r = await run(args, '/tmp', edge);
    expect(r.code).toBe(2);
    expect(r.err[0]).toMatch(message);
    expect(r.out).toEqual([]);
  });

  it('rolls a token found by its name', async () => {
    const { replay, edge } = manager('roll');
    const r = await run(['tokens', 'roll', 'deploy'], '/tmp', edge);
    expect(r.code).toBe(0);
    expect(r.out).toEqual(['test-rolled-token-value']);
    replay.assertDone();
  });

  it('lists the tokens without a value', async () => {
    const { replay, edge } = manager('list');
    const r = await run(['tokens', 'list'], '/tmp', edge);
    expect(r.out).toEqual(['ed17574386854bf78a67040be0a770b0  active  deploy  expires 2027-01-01T00:00:00Z', '9a7806061c88ada191ed06f989cc3dac  disabled  ci']);
    replay.assertDone();
  });

  it('refuses a permission name that Cloudflare does not have', async () => {
    const { edge } = manager('create');
    const r = await run(['tokens', 'create', 'deploy', '--permission', 'Everything Write'], '/tmp', edge);
    expect(r.code).toBe(1);
    expect(r.err).toEqual(['lw edge: Cloudflare has no permission group "Everything Write"']);
  });
});
