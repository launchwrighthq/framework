/** @jsxImportSource react */
// `<ABTest>` and `useABTest` for React in jsdom.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ABTest, AbtestsProvider, useABTest } from '../../../../src/client/services/react.tsx';
import { clientHarness, launchServer } from '../../../support/client.mts';

afterEach(cleanup);

const LAUNCH = { groups: { 'home.hero': 'bold' }, proofs: { 'home.hero': '1.p' } };
const faces = { plain: () => <p>plain face</p>, bold: () => <p>bold face</p> };

describe('ABTest (React)', () => {
  it('draws the launch group, exposes it once, and holds it through a launch refresh', () => {
    const { client, posts } = clientHarness();
    client.setLaunch(LAUNCH);
    render(
      <AbtestsProvider client={client}>
        <ABTest name="home.hero" variants={faces} />
      </AbtestsProvider>,
    );
    expect(screen.getByText('bold face')).toBeTruthy();
    act(() => client.setLaunch({ groups: { 'home.hero': 'plain' }, proofs: {} }));
    expect(screen.getByText('bold face')).toBeTruthy();
    expect(posts.map((p) => [p.kind, 'group' in p ? p.group : null])).toEqual([['exposed', 'bold']]);
  });

  it('paints the remembered group before the launch and exposes the launch group with its proof', async () => {
    const storage = new Map([['lw.abtests.groups', JSON.stringify({ 'home.hero': 'bold' })]]);
    const { client, posts } = clientHarness({ storage });
    render(
      <AbtestsProvider client={client}>
        <ABTest name="home.hero" variants={faces} />
      </AbtestsProvider>,
    );
    expect(screen.getByText('bold face')).toBeTruthy();
    expect(screen.queryByText('plain face')).toBeNull();
    expect(posts).toHaveLength(0);
    act(() => client.setLaunch(LAUNCH));
    await new Promise((r) => setImmediate(r));
    expect(screen.getByText('bold face')).toBeTruthy();
    expect(posts).toEqual([{ kind: 'exposed', exposureId: expect.any(String), test: 'home.hero', group: 'bold', proof: '1.p', surface: 'web' }]);
  });

  it('paints nothing without a remembered group until the launch answer arrives', () => {
    const { client, posts } = clientHarness();
    render(
      <AbtestsProvider client={client}>
        <ABTest name="home.hero" variants={faces} />
      </AbtestsProvider>,
    );
    expect(screen.queryByText('plain face')).toBeNull();
    expect(screen.queryByText('bold face')).toBeNull();
    act(() => client.setLaunch(LAUNCH));
    expect(screen.getByText('bold face')).toBeTruthy();
    expect(posts.map((p) => [p.kind, 'group' in p ? p.group : null, 'proof' in p ? p.proof : null])).toEqual([['exposed', 'bold', '1.p']]);
  });

  it('loads the launch answer again when the subject changes and exposes with the proof of the user', async () => {
    const server = launchServer('bold');
    const { client, posts } = clientHarness({ load: server.load });
    client.setLaunch(await server.load());
    const tree = (subject: string | null, active: boolean) => (
      <AbtestsProvider client={client} subject={subject}>
        <ABTest name="home.hero" active={active} variants={faces} />
      </AbtestsProvider>
    );
    const view = render(tree(null, true));
    server.become('user-1');
    await act(async () => {
      view.rerender(tree('user-1', true));
      await new Promise((r) => setImmediate(r));
    });
    expect(server.loads()).toBe(2);
    view.rerender(tree('user-1', false));
    view.rerender(tree('user-1', true));
    await act(async () => {
      await new Promise((r) => setImmediate(r));
    });
    expect(screen.getByText('bold face')).toBeTruthy();
    const proofs = posts.map((p) => ('proof' in p ? p.proof : undefined));
    expect(posts.map((p) => ('group' in p ? p.group : null))).toEqual(['bold', 'bold']);
    expect([server.accepts('visitor-1', 'bold', proofs[0]), server.accepts('user-1', 'bold', proofs[1])]).toEqual([true, true]);
  });

  it('exposes on each rising edge of active', () => {
    const { client, posts } = clientHarness();
    client.setLaunch(LAUNCH);
    const tree = (active: boolean) => (
      <AbtestsProvider client={client}>
        <ABTest name="home.hero" active={active} variants={faces} />
      </AbtestsProvider>
    );
    const view = render(tree(false));
    expect(posts).toHaveLength(0);
    view.rerender(tree(true));
    view.rerender(tree(false));
    view.rerender(tree(true));
    expect(posts).toHaveLength(2);
  });

  it('gives the group to paint and the group now through useABTest', () => {
    const { client } = clientHarness();
    function Probe() {
      const t = useABTest('home.hero');
      return <p>{`${t.group}:${t.shown ?? 'unknown'}`}</p>;
    }
    render(
      <AbtestsProvider client={client}>
        <Probe />
      </AbtestsProvider>,
    );
    expect(screen.getByText('plain:unknown')).toBeTruthy();
    act(() => client.setLaunch(LAUNCH));
    expect(screen.getByText('bold:bold')).toBeTruthy();
  });
});
