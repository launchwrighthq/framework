// jsdom: the dev state page mounts the named component with the JSON props inside the project
// providers, with the React and the Solid mount, and draws a failure panel for each failure.
// The page and the mounts come from the QA library, with the React and Solid versions of the
// client.
import { QA_DEV_MARKER, QA_STATES_ROOT_ID, readStatesRequest, startStatesPage, type StatesPageOptions } from '@launchwrighthq/qa-engine/states-host';
import { mountReactState, type ReactStateComponent } from '@launchwrighthq/qa-engine/states-host/react';
import { mountSolidState, type SolidStateComponent } from '@launchwrighthq/qa-engine/states-host/solid';
import { createElement, type ReactNode } from 'react';
import type { JSX } from 'solid-js';
import { insert } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const root = (): HTMLElement => document.getElementById(QA_STATES_ROOT_ID) as HTMLElement;

beforeEach(() => {
  document.body.innerHTML = `<main id="${QA_STATES_ROOT_ID}" data-qa-states="${QA_DEV_MARKER}" aria-busy="true"></main>`;
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('readStatesRequest', () => {
  it('reads the component name and the JSON props', () => {
    expect(readStatesRequest('?c=Badge&props={"state":"locked"}', ['Badge'])).toEqual({ name: 'Badge', props: { state: 'locked' } });
    expect(readStatesRequest('?c=Badge', ['Badge'])).toEqual({ name: 'Badge', props: {} });
  });

  it('names each fault of the address', () => {
    expect(readStatesRequest('', ['Badge'])).toBe('No component named. Add ?c=<Component>.');
    expect(readStatesRequest('?c=Other', ['Badge'])).toBe('No component named Other is mountable.');
    expect(readStatesRequest('?c=Badge&props={', ['Badge'])).toMatch(/^props is not JSON/);
    expect(readStatesRequest('?c=Badge&props=[1]', ['Badge'])).toMatch(/^props must be a JSON object/);
  });
});

describe('startStatesPage', () => {
  it('refuses a page without the marked root', async () => {
    document.body.innerHTML = `<main id="${QA_STATES_ROOT_ID}"></main>`;
    await expect(startStatesPage({ search: '?c=Badge', components: {}, mount: () => undefined })).rejects.toMatchObject({ code: 'client.qa.states.root' });
  });
});

// React: function components without JSX.
const ReactBadge = (props: { state: string; label?: string }): ReactNode => createElement('p', { 'data-state': props.state }, `${props.label ?? 'Badge'}: ${props.state}`);
const ReactBroken = (): ReactNode => {
  throw new Error('no data');
};
const ReactProviders = (props: { children?: ReactNode }): ReactNode => createElement('section', { 'data-provider': 'fake' }, props.children);

// Solid: components that return DOM nodes.
const SolidBadge = (props: { state: string; label?: string }): JSX.Element => {
  const el = document.createElement('p');
  el.dataset.state = props.state;
  el.textContent = `${props.label ?? 'Badge'}: ${props.state}`;
  return el;
};
const SolidBroken = (): JSX.Element => {
  throw new Error('no data');
};
const SolidProviders = (props: { children?: JSX.Element }): JSX.Element => {
  const el = document.createElement('section');
  el.dataset.provider = 'fake';
  insert(el, () => props.children);
  return el;
};

const cases = [
  {
    library: 'React',
    options: (search: string): StatesPageOptions<ReactStateComponent> => ({
      search,
      components: {
        Badge: async () => ({ Badge: ReactBadge }),
        Broken: async () => ({ default: ReactBroken }),
        Missing: async () => ({ other: 1 }),
        Failing: async () => Promise.reject(new Error('404 Badge.tsx')),
      },
      wrapper: ReactProviders as ReactStateComponent,
      mount: mountReactState,
    }),
  },
  {
    library: 'Solid',
    options: (search: string): StatesPageOptions<SolidStateComponent> => ({
      search,
      components: {
        Badge: async () => ({ Badge: SolidBadge }),
        Broken: async () => ({ default: SolidBroken }),
        Missing: async () => ({ other: 1 }),
        Failing: async () => Promise.reject(new Error('404 Badge.tsx')),
      },
      wrapper: SolidProviders as SolidStateComponent,
      mount: mountSolidState,
    }),
  },
] as const;

async function start(options: StatesPageOptions<ReactStateComponent> | StatesPageOptions<SolidStateComponent>): Promise<void> {
  // No act(): the React mount renders with flushSync, as in a browser.
  await startStatesPage(options as StatesPageOptions<unknown>);
}

describe.each(cases)('startStatesPage with the $library mount', ({ options }) => {
  it('mounts the named component with the JSON props inside the providers', async () => {
    await start(options('?c=Badge&props={"state":"locked","label":"Plan"}'));
    const subject = root().querySelector('[data-qa-subject="Badge"]');
    expect(subject?.querySelector('section[data-provider="fake"] p[data-state="locked"]')?.textContent).toBe('Plan: locked');
    expect(root().getAttribute('aria-busy')).toBe('false');
    expect(root().querySelector('[role="alert"]')).toBeNull();
  });

  it('mounts the default export when the module has no export with the component name', async () => {
    await start(options('?c=Broken'));
    expect(root().querySelector('[role="alert"]')?.textContent).toContain('Broken threw while rendering: no data');
    expect(root().getAttribute('aria-busy')).toBe('false');
  });

  it.each([
    ['?c=Nope', 'No component named Nope is mountable.'],
    ['?c=Badge&props=oops', 'props is not JSON'],
    ['?c=Missing', 'exports no component named Missing and no default export'],
    ['?c=Failing', 'Failing could not load: 404 Badge.tsx'],
  ])('draws a failure panel with the mountable names for %s', async (search, reason) => {
    await start(options(search));
    const panel = root().querySelector('[role="alert"]');
    expect(panel?.getAttribute('data-qa-states-error')).toBe(QA_DEV_MARKER);
    expect(panel?.textContent).toContain(reason);
    expect(panel?.textContent).toContain('Mountable: Badge, Broken, Failing, Missing');
    expect(root().getAttribute('aria-busy')).toBe('false');
  });
});
