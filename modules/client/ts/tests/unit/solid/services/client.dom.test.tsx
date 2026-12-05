// jsdom: the new-version notice and the update screen state of the Solid adapter.
import { createComponent, createEffect, createRoot, sharedConfig } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientApiError, createReleaseWatch, createUpdateGate, RELEASE_HEADER } from '../../../../src/index.mts';
import { NewVersionNotice, useUpdateRequired } from '../../../../src/solid/index.mts';

describe('Solid NewVersionNotice', () => {
  const hosts: HTMLElement[] = [];
  const host = (): HTMLElement => {
    const el = document.body.appendChild(document.createElement('div'));
    hosts.push(el);
    return el;
  };
  const disposers: Array<() => void> = [];
  beforeEach(() => {
    // A hydration in this worker can leave the hydration registry of its page load open, and a
    // click then reads `_$HY`. The notice renders on a page whose hydration is done.
    (sharedConfig as { done?: boolean }).done = true;
  });
  afterEach(() => {
    for (const dispose of disposers.splice(0)) dispose();
    for (const el of hosts.splice(0)) el.remove();
    sessionStorage.clear();
    vi.unstubAllEnvs();
  });

  it('shows the notice once per release and stays hidden after a reload', () => {
    vi.stubEnv('LW_RELEASE', '1841-aaaaaaa');
    const watch = createReleaseWatch();
    const first = host();
    disposers.push(render(() => createComponent(NewVersionNotice, { watch }), first));
    expect(first.querySelector('[role="status"]')).toBeNull();
    watch.observeResponse(new Response(null, { headers: { [RELEASE_HEADER]: '1842-bbbbbbb' } }));
    expect(first.querySelector('[role="status"]')?.getAttribute('data-release')).toBe('1842-bbbbbbb');
    (first.querySelectorAll('button')[1] as HTMLButtonElement).click();
    expect(first.querySelector('[role="status"]')).toBeNull();

    const reloaded = createReleaseWatch();
    const second = host();
    disposers.push(render(() => createComponent(NewVersionNotice, { watch: reloaded }), second));
    reloaded.observe('1842-bbbbbbb');
    expect(reloaded.get().outdated).toBe(true);
    expect(second.querySelector('[role="status"]')).toBeNull();
  });

  it('gives the update screen state after a client.outdated answer', () => {
    const gate = createUpdateGate();
    let seen = false;
    disposers.push(
      createRoot((dispose) => {
        const state = useUpdateRequired(gate);
        createEffect(() => {
          seen = state().required;
        });
        return dispose;
      }),
    );
    gate.observe(new ClientApiError(426, 'client.outdated', 'Update the app'));
    expect(seen).toBe(true);
  });
});
