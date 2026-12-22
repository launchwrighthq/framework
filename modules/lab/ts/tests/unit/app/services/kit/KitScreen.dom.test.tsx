import { action, boolean, color, CONTROL_KINDS, date, json, multi, number, select, type StoryEntry, text as textControl } from '@launchwrighthq/ui/stories';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LabApp } from '../../../../../src/app/services/shell/LabApp.tsx';
import { KIT_SOURCE } from '../../../../../src/services/kit-protocol.mts';
import { button, click, field, mount, settle, text, typeInto, unmountAll } from '../../../../support/app-dom.tsx';
import { fakeLabApi } from '../../../../support/lab-api.mts';

const BUTTON: StoryEntry = {
  id: 'button',
  group: 'Controls',
  title: 'Button',
  name: 'Button',
  about: 'The main action of a form.',
  from: '@launchwrighthq/ui/react',
  layout: 'centered',
  controls: { variant: select(['primary', 'danger'], 'primary', { about: 'The look.' }), children: textControl('Save'), disabled: boolean(false), onClick: action('onClick') },
  presets: { danger: { variant: 'danger', children: 'Delete' } },
};
const DIALOG: StoryEntry = { id: 'dialog', group: 'Overlays', title: 'Dialog', name: 'Dialog', about: '', layout: 'fill', controls: {}, presets: {} };
const KIT = {
  apps: [{ kit: 'react' as const, base: '/lab/apps/1/', config: 'apps/console/vite.config.ts' }],
  devices: [{ name: 'phone', width: 390, height: 844, scale: 3 }],
  platforms: ['web', 'telegram'],
  locales: ['en'],
};
const IMPORT = "import { Button } from '@launchwrighthq/ui/react';";

async function frameSays(data: unknown): Promise<void> {
  await act(async () => window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data })));
  await settle();
}

async function openKit(path = '/lab/kit/', stories: StoryEntry[] = [BUTTON, DIALOG]): Promise<HTMLElement> {
  window.history.replaceState(null, '', path);
  const host = await mount(<LabApp api={fakeLabApi({ kit: KIT })} />);
  await frameSays({ source: KIT_SOURCE, type: 'catalogue', kit: 'react', stories, faults: [] });
  return host;
}

const codeOf = (host: HTMLElement): string => host.querySelector('.kit-code code')?.textContent ?? '';

beforeEach(() => {
  window.history.replaceState(null, '', '/lab/');
  window.localStorage.clear();
});

afterEach(() => {
  unmountAll();
});

describe('KitScreen', () => {
  it('lists the components by group in the kit order with a count each', async () => {
    const host = await openKit();
    const nav = host.querySelector('nav[aria-label="Components"]')!;
    expect([...nav.querySelectorAll('section')].map((s) => s.getAttribute('aria-label'))).toEqual(['Controls', 'Overlays']);
    expect(text(nav.querySelector('section h2 span')!)).toBe('1');
  });

  it('shows each group of the overview as one gallery frame of live tiles', async () => {
    const host = await openKit();
    expect([...host.querySelectorAll('iframe.kit-gallery')].map((f) => f.getAttribute('src'))).toEqual([
      '/lab/apps/1/~kit?platform=web&theme=light&locale=en&gallery=group%3AControls',
      '/lab/apps/1/~kit?platform=web&theme=light&locale=en&gallery=group%3AOverlays',
    ]);
  });

  it('opens the story of a gallery tile that the frame reports', async () => {
    await openKit();
    await frameSays({ source: KIT_SOURCE, type: 'open', story: 'dialog' });
    expect(window.location.pathname).toBe('/lab/kit/react/dialog');
  });

  it('narrows the nav to the components that match the search of the top bar', async () => {
    const host = await openKit();
    const search = host.querySelector<HTMLInputElement>('.kit-top input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search, 'dia');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect([...host.querySelectorAll('nav[aria-label="Components"] .kit-nav__item')].map(text)).toEqual(['Dialog']);
  });

  it('opens a story with its preview frame, the import line in the code, and the props table', async () => {
    const host = await openKit();
    await click([...host.querySelectorAll('nav[aria-label="Components"] .kit-nav__item')].find((a) => text(a) === 'Button')!);
    expect(window.location.pathname).toBe('/lab/kit/react/button');
    expect(host.querySelector('iframe[title="Button preview"]')?.getAttribute('src')).toContain('/lab/apps/1/~kit?');
    expect(codeOf(host)).toBe(`${IMPORT}\n\n<Button variant="primary">Save</Button>`);
    expect([...host.querySelectorAll('.kit-table tbody tr')].map((r) => text(r.querySelector('td')!))).toEqual(['variant', 'children', 'disabled', 'onClick']);
  });

  it('keeps a props edit in the URL and in the code view', async () => {
    const host = await openKit('/lab/kit/react/button');
    const variant = field(host, 'variant') as HTMLSelectElement;
    await act(async () => {
      variant.value = 'danger';
      variant.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(new URL(window.location.href).searchParams.get('props')).toBe('{"variant":"danger"}');
    expect(codeOf(host)).toBe(`${IMPORT}\n\n<Button variant="danger">Save</Button>`);
  });

  it('sets the defaults plus the preset when a preset is picked', async () => {
    const host = await openKit('/lab/kit/react/button?props=%7B%22disabled%22%3Atrue%7D');
    await click(button(host.querySelector('.kit-presets')!, 'danger'));
    expect(codeOf(host)).toBe(`${IMPORT}\n\n<Button variant="danger">Delete</Button>`);
    expect(new URL(window.location.href).searchParams.get('props')).toBeNull();
  });

  it('shows every preset in one gallery frame on the Variants tab', async () => {
    const host = await openKit('/lab/kit/react/button');
    await click(host.querySelector('#kit-tab-Variants')!);
    expect(host.querySelector('#kit-panel-Variants iframe')?.getAttribute('src')).toContain('gallery=story%3Abutton');
    expect(host.querySelector<HTMLElement>('#kit-panel-Preview')?.hidden).toBe(true);
  });

  it('logs the action calls that the frame reports for the story', async () => {
    const host = await openKit('/lab/kit/react/button');
    await frameSays({ source: KIT_SOURCE, type: 'action', story: 'button', name: 'onClick', args: '[click event]' });
    expect(text(host.querySelector('.kit-log')!)).toBe('onClick([click event])');
  });

  it('keeps the dark look across a reload and gives it to the frames', async () => {
    const host = await openKit();
    await click(host.querySelector('button[aria-label="Use the dark look"]')!);
    expect(host.querySelector('.kit-shell')?.getAttribute('data-theme')).toBe('dark');
    expect(host.querySelector('iframe.kit-gallery')?.getAttribute('src')).toContain('theme=dark');
    expect(window.localStorage.getItem('lw-lab-kit-chrome')).toBe('dark');
  });

  it('clears the action log with its Clear button', async () => {
    const host = await openKit('/lab/kit/react/button');
    await frameSays({ source: KIT_SOURCE, type: 'action', story: 'button', name: 'onClick', args: '[click event]' });
    await click(button(host.querySelector('section[aria-label="Actions"]')!, 'Clear'));
    expect(host.querySelector('.kit-log')).toBeNull();
  });

  it('names the kit without an app and lab.apps in the nav', async () => {
    const host = await openKit();
    expect([...host.querySelectorAll('nav[aria-label="Components"] [role="note"]')].map(text)).toEqual([
      'No app of this project builds with Solid. The Solid stories need a Solid app. Add the Vite config of a Solid app to lab.apps.',
    ]);
  });

  it('names the kit and lab.apps on a link to a story of a kit with no app', async () => {
    const host = await openKit('/lab/kit/solid/note');
    expect(text(host.querySelector('.kit-main')!)).toContain('No app of this project builds with Solid');
    expect(text(host.querySelector('.kit-main')!)).toContain('Add the Vite config of a Solid app to lab.apps. The story note shows then.');
    expect(host.querySelector('iframe[title="Note preview"]')).toBeNull();
  });

  it('names the config keys when no app of the project renders stories', async () => {
    window.history.replaceState(null, '', '/lab/kit/');
    const host = await mount(<LabApp api={fakeLabApi({ kit: { ...KIT, apps: [] } })} />);
    expect(text(host)).toContain('Set lab.client to the Vite config of a Solid or React app');
  });
});

const FIELDS: StoryEntry = {
  id: 'fields',
  group: 'Inputs',
  title: 'Fields',
  name: 'Fields',
  about: '',
  layout: 'centered',
  controls: {
    label: textControl('Save'),
    note: textControl('One line', { multiline: true }),
    count: number(1, { min: 0, max: 9 }),
    open: boolean(false),
    size: select(['sm', 'lg'], 'sm'),
    tags: multi(['a', 'b', 'c'], ['a']),
    tint: color('#000000'),
    day: date('2026-01-01'),
    data: json({ rows: 1 }),
  },
  presets: {},
};

async function pick(el: Element, value: string): Promise<void> {
  await act(async () => {
    (el as HTMLSelectElement).value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function toggle(host: HTMLElement, name: string): HTMLElement {
  return [...host.querySelectorAll<HTMLElement>('button[role="switch"]')].find((b) => text(b).trim() === name)!;
}

/** One edit per control kind of the props panel, and the changed props that the URL then holds. */
const EDITS: Array<[string, (host: HTMLElement) => Promise<void>, Record<string, unknown>]> = [
  ['text', (host) => typeInto(field(host, 'label'), 'Send'), { label: 'Send' }],
  ['multiline text', (host) => typeInto(field(host, 'note'), 'Two\nlines'), { note: 'Two\nlines' }],
  ['number', (host) => typeInto(field(host, 'count'), '7'), { count: 7 }],
  ['boolean', (host) => click(toggle(host, 'open')), { open: true }],
  ['select', (host) => pick(field(host, 'size'), 'lg'), { size: 'lg' }],
  ['multi', (host) => click(field(host, 'b')), { tags: ['a', 'b'] }],
  ['color', (host) => typeInto(field(host, 'tint'), '#ff0000'), { tint: '#ff0000' }],
  ['date', (host) => typeInto(field(host, 'day'), '2026-12-24'), { day: '2026-12-24' }],
  ['json', (host) => typeInto(field(host, 'data'), '{"rows":2}'), { data: { rows: 2 } }],
];

const changed = (): unknown => JSON.parse(new URL(window.location.href).searchParams.get('props') ?? '{}');

describe('KitControls', () => {
  it('gives every control kind but action a case of the edit table', () => {
    const kinds = new Set(Object.values(FIELDS.controls).map((c) => c.kind));
    expect([...kinds].sort()).toEqual(CONTROL_KINDS.filter((k) => k !== 'action').sort());
  });

  it.each(EDITS)('edits the prop of a %s control in the props panel', async (_kind, edit, props) => {
    const host = await openKit('/lab/kit/react/fields', [FIELDS]);
    await edit(host);
    await settle();
    expect(changed()).toEqual(props);
  });

  it('keeps the prop of a json control while its text does not parse', async () => {
    const host = await openKit('/lab/kit/react/fields', [FIELDS]);
    await typeInto(field(host, 'data'), '{"rows":');
    await settle();
    expect(changed()).toEqual({});
    expect(host.querySelector('.lab-kit-json [role="alert"]')).not.toBeNull();
  });

  it('shows no field for an action control', async () => {
    // BUTTON has four controls, and onClick is its action.
    const host = await openKit('/lab/kit/react/button');
    expect(host.querySelector('.lab-kit-controls')?.children.length).toBe(Object.keys(BUTTON.controls).length - 1);
  });
});
