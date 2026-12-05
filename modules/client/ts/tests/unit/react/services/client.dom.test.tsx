// jsdom: the new-version notice and the update screen state of the React adapter.
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClientApiError, createReleaseWatch, createUpdateGate, RELEASE_HEADER } from '../../../../src/index.mts';
import { NewVersionNotice, useUpdateRequired } from '../../../../src/react/index.mts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('React NewVersionNotice', () => {
  const roots: Root[] = [];
  const hosts: HTMLElement[] = [];
  afterEach(async () => {
    for (const root of roots.splice(0)) await act(async () => root.unmount());
    for (const el of hosts.splice(0)) el.remove();
    sessionStorage.clear();
    vi.unstubAllEnvs();
  });

  async function mount(node: ReactNode): Promise<HTMLElement> {
    const el = document.body.appendChild(document.createElement('div'));
    hosts.push(el);
    const root = createRoot(el);
    roots.push(root);
    await act(async () => root.render(node));
    return el;
  }

  it('shows the notice once per release and stays hidden after a reload', async () => {
    vi.stubEnv('LW_RELEASE', '1841-aaaaaaa');
    const watch = createReleaseWatch();
    const first = await mount(createElement(NewVersionNotice, { watch, text: 'New version' }));
    expect(first.querySelector('[role="status"]')).toBeNull();
    await act(async () => watch.observeResponse(new Response(null, { headers: { [RELEASE_HEADER]: '1842-bbbbbbb' } })));
    expect(first.querySelector('[role="status"]')?.textContent).toContain('New version');

    const reloaded = createReleaseWatch();
    const second = await mount(createElement(NewVersionNotice, { watch: reloaded }));
    await act(async () => reloaded.observe('1842-bbbbbbb'));
    expect(reloaded.get().outdated).toBe(true);
    expect(second.querySelector('[role="status"]')).toBeNull();
  });

  it('gives the update screen state after a client.outdated answer', async () => {
    const gate = createUpdateGate();
    const Screen = (): ReactNode => (useUpdateRequired(gate).required ? createElement('p', null, 'update') : null);
    const el = await mount(createElement(Screen));
    await act(async () => gate.observe(new ClientApiError(426, 'client.outdated', 'Update the app')));
    expect(el.textContent).toBe('update');
  });
});
