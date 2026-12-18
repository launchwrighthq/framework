import { describe, expect, it } from 'vitest';
import { TailscaleStep } from '../../../../src/drivers/step/network.mts';
import { FakeProcesses, FakeTailnet } from '../../../../src/testing/fake-process.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';

const KEY = 'tskey-auth-fake-0001';

function world(opts: { online?: boolean; ci?: boolean; settings?: Record<string, unknown> } = {}) {
  const net = new FakeTailnet(KEY);
  net.online = opts.online ?? false;
  const step = new TailscaleStep(opts.settings ?? {}, { run: net.run });
  const ctx = stepContext({ ci: opts.ci ?? false, env: { TAILSCALE_AUTHKEY: KEY, PATH: '/usr/bin' } });
  return { net, step, ctx };
}

describe('TailscaleStep', () => {
  it('names TAILSCALE_AUTHKEY as its key', () => {
    expect(world().step.requires()).toEqual(['TAILSCALE_AUTHKEY']);
  });

  it('has the title Network', () => {
    expect(world().step.title).toBe('Network');
  });

  it('reports unchanged on a laptop that is on the tailnet already', async () => {
    const { net, step, ctx } = world({ online: true });
    expect(await step.plan(ctx)).toEqual({ state: 'unchanged', summary: 'on the tailnet' });
    expect(net.lines()).toEqual(['tailscale status --json']);
  });

  it('joins with the auth key from a key file and never puts the key in argv', async () => {
    const { net, step, ctx } = world({ settings: { hostname: 'ci-deploy' } });
    const plan = await step.plan(ctx);
    expect(plan.state).toBe('planned');
    expect(await step.apply(plan, ctx)).toEqual({ state: 'changed', summary: 'joined the tailnet' });
    expect(net.keysRead).toEqual([KEY]);
    expect(net.lines().join('\n')).not.toContain(KEY);
    expect(net.calls[1]?.args).toEqual(['up', expect.stringMatching(/^--auth-key=file:\/.+\/authkey$/), '--hostname=ci-deploy']);
    expect(net.calls[1]?.env).toBe(ctx.env);
    expect((await step.plan(ctx)).state).toBe('unchanged');
  });

  it('leaves the tailnet at the end of a CI run that joined it', async () => {
    const { net, step, ctx } = world({ ci: true });
    await step.apply(await step.plan(ctx), ctx);
    expect(net.online).toBe(true);
    await step.finish(ctx);
    expect({ online: net.online, last: net.lines().at(-1) }).toEqual({ online: false, last: 'tailscale logout' });
  });

  it('stays on the tailnet at the end of a laptop run', async () => {
    const { net, step, ctx } = world();
    await step.apply(await step.plan(ctx), ctx);
    await step.finish(ctx);
    expect(net.online).toBe(true);
  });

  it('keeps a CI runner on the tailnet when it joined before the run', async () => {
    const { net, step, ctx } = world({ ci: true, online: true });
    await step.plan(ctx);
    await step.finish(ctx);
    expect({ online: net.online, calls: net.lines() }).toEqual({ online: true, calls: ['tailscale status --json'] });
  });

  it('runs tailscale through the configured command prefix', async () => {
    const { net, step, ctx } = world({ settings: { tailscale: ['sudo', '-n', 'tailscale'] } });
    await step.plan(ctx);
    expect(net.lines()).toEqual(['sudo -n tailscale status --json']);
  });

  it('fails the join with deploy.step.network.join when tailscale refuses the key', async () => {
    const { step, ctx } = world();
    const bad = { ...ctx, env: { TAILSCALE_AUTHKEY: 'tskey-auth-wrong-0002' } };
    await expect(step.apply(await step.plan(bad), bad)).rejects.toMatchObject({ code: 'deploy.step.network.join', message: 'tailscale up failed (exit 1): backend error: invalid key' });
  });

  it('fails the plan with deploy.step.network.status when tailscaled does not answer', async () => {
    const down = new FakeProcesses().on(() => ({ code: 1, stderr: 'failed to connect to local tailscaled' }));
    const step = new TailscaleStep({}, { run: down.run });
    await expect(step.plan(stepContext())).rejects.toMatchObject({
      code: 'deploy.step.network.status',
      message: 'tailscale status failed (exit 1): failed to connect to local tailscaled. Start tailscaled on this machine.',
    });
  });
});
