/** @jsxImportSource react */
// The markup of the HTML binding against the React kit: each open component has the same tags,
// classes, roles, states and texts on both sides, so `kit.css` styles both.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bind } from '../../../../src/html/index.mts';
import { Collapsible, ConfirmDialog, createToastStore, DateRangeFilter, Dialog, Menu, Popover, Sheet, Tabs, Toaster, Tooltip } from '../../../../src/react/index.mts';
import { outline, PAGE } from '../../../support/html.mts';
import { fullMenu } from '../../../support/menu-cases.mts';
import { HALF_MONTH } from '../../../support/dates.mts';
import { PRESET_DAYS } from '../../../../src/services/dates.mts';

let root: Root;
let kit: HTMLElement;
let page: HTMLElement;
let release: () => void;
const width = window.innerWidth;
const nothing = (): void => undefined;

beforeEach(() => {
  kit = document.createElement('div');
  page = document.createElement('div');
  document.body.append(kit, page);
  root = createRoot(kit);
  release = nothing;
});

afterEach(() => {
  act(() => root.unmount());
  release();
  kit.remove();
  page.remove();
  window.innerWidth = width;
});

const part = (host: Element, selector: string): HTMLElement => {
  const el = host.querySelector<HTMLElement>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${host.innerHTML}`);
  return el;
};

/** Draws the React side, runs `use` on it, and gives the outline of `selector`. */
async function ofReact(node: ReactNode, selector: string, use: (host: HTMLElement) => void = nothing): Promise<string> {
  await act(async () => root.render(node));
  await act(async () => use(kit));
  return outline(part(kit, selector));
}

/** The same for the bound page. A floating panel takes its side a microtask later. */
async function ofPage(html: string, selector: string, use: (host: HTMLElement) => void = nothing): Promise<string> {
  page.innerHTML = html;
  release = bind(page);
  await act(async () => use(page));
  return outline(part(page, selector));
}

const pressOn =
  (selector: string) =>
  (host: HTMLElement): void =>
    part(host, selector).click();

const rename = (
  <>
    <input />
    <button type="button">Cancel</button>
  </>
);

describe('the markup of the HTML binding', () => {
  it('draws the dialog of the React kit', async () => {
    const react = await ofReact(
      <Dialog open onClose={nothing} title="Rename the project" description="Members see the new name.">
        {rename}
      </Dialog>,
      '.lw-dialog__backdrop',
    );
    expect(await ofPage(PAGE.dialog, '.lw-dialog__backdrop', pressOn('#open-dialog'))).toBe(react);
  });

  it('draws the sheet of the React kit', async () => {
    const react = await ofReact(
      <Sheet open onClose={nothing} title="Filters" side="left" size="lg">
        <input />
      </Sheet>,
      '.lw-sheet__backdrop',
    );
    expect(await ofPage(PAGE.sheet, '.lw-sheet__backdrop', pressOn('#open-sheet'))).toBe(react);
  });

  it.each([
    ['', undefined],
    ['data-lw-confirm-phrase="atlas"', 'atlas'],
  ])('draws the confirm dialog of the React kit (%s)', async (attribute, phrase) => {
    const react = await ofReact(
      <ConfirmDialog open danger phrase={phrase} title="Delete 3 rows?" description="Nobody can restore them." confirmLabel="Delete" onClose={nothing} onConfirm={nothing} />,
      '.lw-dialog__backdrop',
    );
    expect(await ofPage(PAGE.confirm.replace('data-lw-danger', `data-lw-danger ${attribute}`), '.lw-dialog__backdrop', pressOn('#submit'))).toBe(react);
  });

  it('completes a menu to the markup of the React kit', async () => {
    const open = pressOn('.lw-menu__trigger');
    const react = await ofReact(<Menu label="Actions" items={fullMenu({ reminders: false, owner: 'dana' }, nothing)} />, '.lw-menu', open);
    const own = await ofPage(PAGE.menu, '.lw-menu', (host) => {
      open(host);
      // The React kit draws a sub-menu when it opens.
      part(host, '.lw-menu__list .lw-menu__list').remove();
      part(host, '[data-path="2"]').removeAttribute('aria-controls');
    });
    expect(own).toBe(react);
  });

  it('completes the sub-menu to the markup of the React kit', async () => {
    const open = (host: HTMLElement): void => {
      part(host, '.lw-menu__trigger').click();
      part(host, '[data-path="2"]').click();
    };
    const sub = '.lw-menu__list .lw-menu__list';
    const react = await ofReact(<Menu label="Actions" items={fullMenu({ reminders: false, owner: 'dana' }, nothing)} />, '.lw-menu', pressOn('.lw-menu__trigger')).then(async () => {
      await act(async () => part(kit, '[data-path="2"]').click());
      return outline(part(kit, sub));
    });
    expect(await ofPage(PAGE.menu, sub, open)).toBe(react);
  });

  it('completes tabs to the markup of the React kit', async () => {
    const items = ['Overview', 'Members', 'Billing'].map((label, index) => ({ id: label, label, disabled: index === 2, content: () => ['First', 'Second', 'Third'][index] }));
    const react = await ofReact(<Tabs label="Project" defaultValue="Members" keepPanels items={items} />, '.lw-tabs', (host) => {
      // The React kit draws a panel when its tab opens.
      part(host, '[role="tab"]').click();
    });
    const own = await ofPage(PAGE.tabs, '.lw-tabs', (host) => {
      part(host, '[role="tab"]').click();
      part(host, '[role="tabpanel"]:last-child').textContent = '';
    });
    expect(own).toBe(react);
  });

  it('completes a tooltip to the markup of the React kit', async () => {
    const focus = (host: HTMLElement): void => part(host, 'button').focus();
    const react = await ofReact(<Tooltip content="Exports every row">{(trigger) => <button type="button" {...trigger}>Export</button>}</Tooltip>, '.lw-tooltip', focus);
    expect(await ofPage(PAGE.tooltip, '.lw-tooltip', focus)).toBe(react);
  });

  it('completes a popover to the markup of the React kit', async () => {
    const open = pressOn('.lw-popover__trigger');
    const react = await ofReact(
      <Popover label="Columns">
        <button type="button">Done</button>
      </Popover>,
      '.lw-popover',
      open,
    );
    expect(await ofPage(PAGE.popover, '.lw-popover', open)).toBe(react);
  });

  it('completes a collapsible to the markup of the React kit', async () => {
    const open = pressOn('.lw-collapsible__trigger');
    const react = await ofReact(<Collapsible title="Advanced">Body</Collapsible>, '.lw-collapsible', open);
    expect(await ofPage(PAGE.collapsible, '.lw-collapsible', open)).toBe(react);
  });

  it('draws the toasts of the React kit', async () => {
    const store = createToastStore();
    const undo = { label: 'Undo', onClick: nothing };
    store.push({ message: 'Archived.', tone: 'success', detail: 'Atlas', action: undo });
    store.push({ message: 'Importing.', busy: true });
    const react = await ofReact(<Toaster store={store} />, '.lw-toast__region');
    await ofPage('<p></p>', 'p');
    window.lw?.toast({ text: 'Archived.', tone: 'success', detail: 'Atlas', action: undo });
    window.lw?.toast({ text: 'Importing.', busy: true });
    expect(outline(part(document.body, ':scope > .lw-toast__region'))).toBe(react);
  });

  const presets = [
    { id: 'today', label: 'Today', days: PRESET_DAYS.today },
    { id: 'lastMonth', label: 'Last month', days: PRESET_DAYS.lastMonth },
    { id: 'all', label: 'All time', days: () => null },
  ];
  const filter = <DateRangeFilter label="Created" presets={presets} value={HALF_MONTH} onChange={nothing} timeZone="Europe/Berlin" locale="en-GB" />;

  it('draws the open date range filter of the React kit', async () => {
    const open = pressOn('.lw-date-range-filter__trigger');
    const react = await ofReact(filter, '.lw-date-range-filter', open);
    expect(react).toContain('Apply');
    expect(await ofPage(PAGE.dateRange, '.lw-date-range-filter', open)).toBe(react);
  });

  it('draws the date range sheet of the React kit on a phone, with the select closed', async () => {
    window.innerWidth = 390;
    const open = pressOn('.lw-date-range-filter__trigger');
    const react = await ofReact(filter, '.lw-date-range-filter', open);
    expect(react).toContain('lw-sheet--bottom');
    // The React kit draws a list of its own for the select, and this select keeps the one of the system.
    expect(await ofPage(PAGE.dateRange, '.lw-date-range-filter', open)).toBe(react.replace(/select \[aria-expanded=false \| /, 'select ['));
  });
});
