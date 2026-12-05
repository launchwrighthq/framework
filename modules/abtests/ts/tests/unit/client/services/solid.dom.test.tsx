/** @jsxImportSource solid-js */
// `<ABTest>` and `useABTest` for Solid in jsdom.
import { cleanup, render, screen } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';
import { ABTest, AbtestsProvider, useABTest } from '../../../../src/client/services/solid.tsx';
import { clientHarness, launchServer } from '../../../support/client.mts';

afterEach(cleanup);

const LAUNCH = { groups: { 'home.hero': 'bold' }, proofs: { 'home.hero': '1.p' } };

describe('ABTest (Solid)', () => {
  it('draws the launch group, exposes it once, and holds it through a launch refresh', () => {
    const { client, posts } = clientHarness();
    client.setLaunch(LAUNCH);
    render(() => (
      <AbtestsProvider client={client}>
        <ABTest name="home.hero" variants={{ plain: () => <p>plain face</p>, bold: () => <p>bold face</p> }} />
      </AbtestsProvider>
    ));
    expect(screen.getByText('bold face')).toBeTruthy();
    client.setLaunch({ groups: { 'home.hero': 'plain' }, proofs: {} });
    expect(screen.getByText('bold face')).toBeTruthy();
    expect(posts.map((p) => [p.kind, 'group' in p ? p.group : null])).toEqual([['exposed', 'bold']]);
  });

  it('paints the remembered group before the launch and exposes the launch group with its proof', async () => {
    const storage = new Map([['lw.abtests.groups', JSON.stringify({ 'home.hero': 'bold' })]]);
    const { client, posts } = clientHarness({ storage });
    render(() => (
      <AbtestsProvider client={client}>
        <ABTest name="home.hero" variants={{ plain: () => <p>plain face</p>, bold: () => <p>bold face</p> }} />
      </AbtestsProvider>
    ));
    expect(screen.getByText('bold face')).toBeTruthy();
    expect(screen.queryByText('plain face')).toBeNull();
    expect(posts).toHaveLength(0);
    client.setLaunch(LAUNCH);
    await new Promise((r) => setImmediate(r));
    expect(screen.getByText('bold face')).toBeTruthy();
    expect(posts).toEqual([{ kind: 'exposed', exposureId: expect.any(String), test: 'home.hero', group: 'bold', proof: '1.p', surface: 'web' }]);
  });

  it('paints nothing without a remembered group until the launch answer arrives', () => {
    const { client, posts } = clientHarness();
    render(() => (
      <AbtestsProvider client={client}>
        <ABTest name="home.hero" variants={{ plain: () => <p>plain face</p>, bold: () => <p>bold face</p> }} />
      </AbtestsProvider>
    ));
    expect(screen.queryByText('plain face')).toBeNull();
    expect(screen.queryByText('bold face')).toBeNull();
    client.setLaunch(LAUNCH);
    expect(screen.getByText('bold face')).toBeTruthy();
    expect(posts.map((p) => [p.kind, 'group' in p ? p.group : null, 'proof' in p ? p.proof : null])).toEqual([['exposed', 'bold', '1.p']]);
  });

  it('loads the launch answer again when the subject changes and exposes with the proof of the user', async () => {
    const server = launchServer('bold');
    const { client, posts } = clientHarness({ load: server.load });
    client.setLaunch(await server.load());
    const [subject, setSubject] = createSignal<string | null>(null);
    const [active, setActive] = createSignal(true);
    render(() => (
      <AbtestsProvider client={client} subject={subject()}>
        <ABTest name="home.hero" active={active()} variants={{ plain: () => <p>plain face</p>, bold: () => <p>bold face</p> }} />
      </AbtestsProvider>
    ));
    server.become('user-1');
    setSubject('user-1');
    await new Promise((r) => setImmediate(r));
    expect(server.loads()).toBe(2);
    setActive(false);
    setActive(true);
    await new Promise((r) => setImmediate(r));
    expect(screen.getByText('bold face')).toBeTruthy();
    const proofs = posts.map((p) => ('proof' in p ? p.proof : undefined));
    expect(posts.map((p) => ('group' in p ? p.group : null))).toEqual(['bold', 'bold']);
    expect([server.accepts('visitor-1', 'bold', proofs[0]), server.accepts('user-1', 'bold', proofs[1])]).toEqual([true, true]);
  });

  it('exposes on each rising edge of active', () => {
    const { client, posts } = clientHarness();
    client.setLaunch(LAUNCH);
    const [active, setActive] = createSignal(false);
    render(() => (
      <AbtestsProvider client={client}>
        <ABTest name="home.hero" active={active()} variants={{ plain: () => <p>plain</p>, bold: () => <p>bold</p> }} />
      </AbtestsProvider>
    ));
    expect(posts).toHaveLength(0);
    setActive(true);
    setActive(false);
    setActive(true);
    expect(posts).toHaveLength(2);
  });

  it('gives the group to paint and the group now through useABTest', () => {
    const { client } = clientHarness();
    function Probe() {
      const t = useABTest('home.hero');
      return <p>{`${t.group()}:${t.shown() ?? 'unknown'}`}</p>;
    }
    render(() => (
      <AbtestsProvider client={client}>
        <Probe />
      </AbtestsProvider>
    ));
    expect(screen.getByText('plain:unknown')).toBeTruthy();
    client.setLaunch(LAUNCH);
    expect(screen.getByText('bold:bold')).toBeTruthy();
  });
});
