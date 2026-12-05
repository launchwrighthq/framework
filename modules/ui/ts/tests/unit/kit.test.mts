// Both kits render each component to a string on the server (solid-js/web renderToString and
// react-dom/server). The same assertions run on both: roles, ARIA attributes and kit classes.
import { JSDOM } from 'jsdom';
import { createElement, Fragment } from 'react';
import { renderToString as reactToString } from 'react-dom/server';
import { renderToString as solidToString } from 'solid-js/web';
import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../support/react/kit.tsx';
import { cases as solidCases } from '../support/solid/kit.tsx';

type Render = (name: string) => Document;

function parse(html: string): Document {
  return new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
}

const kits: Array<[string, Render]> = [
  [
    'solid',
    (name) => {
      const build = solidCases[name];
      if (build === undefined) throw new Error(`no solid case ${name}`);
      return parse(solidToString(build));
    },
  ],
  [
    'react',
    (name) => {
      const build = reactCases[name];
      if (build === undefined) throw new Error(`no react case ${name}`);
      return parse(reactToString(createElement(Fragment, null, build())));
    },
  ],
];

function one(doc: Document, selector: string): Element {
  const el = doc.querySelector(selector);
  if (el === null) throw new Error(`no element ${selector} in ${doc.body.innerHTML}`);
  return el;
}

function byId(doc: Document, id: string | null): Element {
  const el = id === null ? null : doc.getElementById(id);
  if (el === null) throw new Error(`no element with id ${id}`);
  return el;
}

function classes(el: Element): string[] {
  return (el.getAttribute('class') ?? '').split(' ').filter(Boolean);
}

it('both kits have the same cases', () => {
  expect(Object.keys(reactCases).sort()).toEqual(Object.keys(solidCases).sort());
});

describe.each(kits)('%s kit on the server', (_kit, render) => {
  it('Button: a type=button button with variant and size classes, busy while loading', () => {
    const button = one(render('button'), 'button');
    expect(button.getAttribute('type')).toBe('button');
    expect(classes(button)).toEqual(['lw-button', 'lw-button--danger', 'lw-button--sm']);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.textContent).toBe('Save');
  });

  it('Input: a label for the field, hint and error linked by aria-describedby, aria-invalid', () => {
    const doc = render('input');
    const field = one(doc, 'input');
    expect(one(doc, 'label').getAttribute('for')).toBe('email');
    expect(field.id).toBe('email');
    expect(field.getAttribute('type')).toBe('email');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe('email-hint email-error');
    expect(one(doc, '#email-hint').textContent).toBe('We never share it');
    expect(one(doc, '#email-error').getAttribute('role')).toBe('alert');
  });

  it('Select: a labelled native select with a disabled placeholder and the options', () => {
    const doc = render('select');
    const select = one(doc, 'select');
    expect(one(doc, 'label').getAttribute('for')).toBe(select.id);
    const options = Array.from(select.querySelectorAll('option'));
    expect(options.map((o) => o.textContent)).toEqual(['Pick one', 'Free', 'Pro', 'Team']);
    expect(options[0]?.hasAttribute('disabled')).toBe(true);
    expect(options[3]?.hasAttribute('disabled')).toBe(true);
  });

  it('Checkbox: a checked checkbox inside its label', () => {
    const doc = render('checkbox');
    const box = one(doc, 'label.lw-checkbox > input');
    expect(box.getAttribute('type')).toBe('checkbox');
    expect(box.hasAttribute('checked')).toBe(true);
    expect(one(doc, '.lw-checkbox__label').textContent).toBe('Accept');
  });

  it('Toggle: a switch button with aria-checked', () => {
    const toggle = one(render('toggle'), '[role="switch"]');
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle.textContent).toBe('Wi-Fi');
  });

  it('Dialog: a modal dialog labelled by its title and described by its description', () => {
    const doc = render('dialog');
    const dialog = one(doc, '[role="dialog"]');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('tabindex')).toBe('-1');
    expect(byId(doc, dialog.getAttribute('aria-labelledby')).textContent).toBe('Delete file');
    expect(byId(doc, dialog.getAttribute('aria-describedby')).textContent).toBe('This cannot be undone');
    expect(render('closedDialog').querySelector('[role="dialog"]')).toBeNull();
  });

  it('Toaster: a labelled region; a neutral toast is a status, an error or warning toast an alert', () => {
    const doc = render('toast');
    expect(one(doc, 'section.lw-toast__region').getAttribute('aria-label')).toBe('Notifications');
    const toasts = Array.from(doc.querySelectorAll('.lw-toast'));
    expect(toasts.map((t) => t.getAttribute('role'))).toEqual(['status', 'alert', 'alert']);
    expect(classes(toasts[1] as Element)).toContain('lw-toast--error');
    expect(classes(toasts[2] as Element)).toContain('lw-toast--warning');
    expect(one(doc, '.lw-toast__close').getAttribute('aria-label')).toBe('Dismiss');
  });

  it('Tooltip: the trigger is described by a hidden role=tooltip', () => {
    const doc = render('tooltip');
    const tip = one(doc, '[role="tooltip"]');
    expect(one(doc, 'button').getAttribute('aria-describedby')).toBe(tip.id);
    expect(tip.hasAttribute('hidden')).toBe(true);
    expect(tip.textContent).toBe('Copy link');
  });

  it('Tabs: tablist, tabs with roving tabindex, panels labelled by their tab', () => {
    const doc = render('tabs');
    expect(one(doc, '[role="tablist"]').getAttribute('aria-label')).toBe('Settings');
    const tabs = Array.from(doc.querySelectorAll('[role="tab"]'));
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(tabs.map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    expect(tabs[1]?.hasAttribute('disabled')).toBe(true);
    const panels = Array.from(doc.querySelectorAll('[role="tabpanel"]'));
    expect(panels).toHaveLength(3);
    panels.forEach((panel, i) => {
      expect(panel.getAttribute('aria-labelledby')).toBe(tabs[i]?.id);
      expect(tabs[i]?.getAttribute('aria-controls')).toBe(panel.id);
    });
    expect(panels.map((p) => p.hasAttribute('hidden'))).toEqual([false, true, true]);
    expect(panels[0]?.textContent).toBe('General panel');
  });

  it('Menu: a menu button that controls a hidden menu of menuitems', () => {
    const doc = render('menu');
    const trigger = one(doc, 'button.lw-menu__trigger');
    const menu = one(doc, '[role="menu"]');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(menu.getAttribute('aria-labelledby')).toBe(trigger.id);
    expect(menu.hasAttribute('hidden')).toBe(true);
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    expect(items.map((i) => i.textContent)).toEqual(['Copy', 'Paste', 'Delete']);
    expect(items.map((i) => i.getAttribute('tabindex'))).toEqual(['-1', '-1', '-1']);
    expect(items[1]?.getAttribute('aria-disabled')).toBe('true');
  });

  it('Badge, Avatar, Skeleton and Card', () => {
    expect(classes(one(render('badge'), 'span'))).toEqual(['lw-badge', 'lw-badge--error']);
    const initials = one(render('avatarInitials'), '.lw-avatar');
    expect(initials.getAttribute('role')).toBe('img');
    expect(initials.getAttribute('aria-label')).toBe('Ada Lovelace');
    expect(one(render('avatarInitials'), '.lw-avatar__initials').textContent).toBe('AL');
    const image = one(render('avatarImage'), 'img');
    expect(image.getAttribute('alt')).toBe('Ada Lovelace');
    expect(classes(one(render('avatarImage'), '.lw-avatar'))).toContain('lw-avatar--lg');
    const skeleton = one(render('skeleton'), '.lw-skeleton');
    expect(skeleton.getAttribute('aria-hidden')).toBe('true');
    expect(skeleton.getAttribute('style')).toContain('width:');
    const doc = render('card');
    const card = one(doc, 'section.lw-card');
    expect(byId(doc, card.getAttribute('aria-labelledby')).textContent).toBe('Usage');
  });

  it('KitProvider adds the theme override classes after the kit classes', () => {
    expect(classes(one(render('themed'), 'button'))).toEqual(['lw-button', 'lw-button--primary', 'lw-button--md', 'brand-button']);
  });
});

describe.each(kits)('%s kit parts on the server', (_kit, render) => {
  it('Sheet: a modal dialog on its side with a named close button', () => {
    const doc = render('sheet');
    const sheet = one(doc, '[role="dialog"]');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(sheet.getAttribute('data-side')).toBe('bottom');
    expect(classes(sheet)).toContain('lw-sheet--bottom');
    expect(byId(doc, sheet.getAttribute('aria-labelledby')).textContent).toBe('Filters');
    expect(byId(doc, sheet.getAttribute('aria-describedby')).textContent).toBe('Narrow the list');
    expect(one(doc, '.lw-sheet__close').getAttribute('aria-label')).toBe('Close filters');
  });

  it('Popover: a collapsed trigger that controls a hidden panel', () => {
    const doc = render('popover');
    const trigger = one(doc, '.lw-popover__trigger');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    const panel = byId(doc, trigger.getAttribute('aria-controls'));
    expect(panel.hasAttribute('hidden')).toBe(true);
    expect(panel.getAttribute('aria-label')).toBe('Filter panel');
  });

  it('Textarea: a labelled field with hint and error described', () => {
    const doc = render('textarea');
    const field = one(doc, 'textarea');
    expect(one(doc, 'label').getAttribute('for')).toBe('note');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe('note-hint note-error');
  });

  it('SearchableSelect: a collapsed combobox that shows the chosen label', () => {
    const doc = render('searchHarness');
    const box = one(doc, '[role="combobox"]');
    expect(box.getAttribute('aria-expanded')).toBe('false');
    expect(box.getAttribute('value')).toBe('Zürich');
    expect(byId(doc, box.getAttribute('aria-controls')).getAttribute('role')).toBe('listbox');
  });

  it('ToggleGroup, RadioGroup and MultiSelect mark the chosen values', () => {
    const toggles = Array.from(render('toggleGroup').querySelectorAll('[role="group"] button'));
    expect(toggles.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    const radios = Array.from(render('radioGroup').querySelectorAll('input[type="radio"]'));
    expect(radios.map((r) => r.hasAttribute('checked'))).toEqual([false, true, false]);
    expect(one(render('radioGroup'), 'legend').textContent).toBe('Plan');
    expect(one(render('multiSelect'), '.lw-popover__trigger').textContent).toBe('Plans (1)');
  });

  it('CodeInput: a numeric one-time-code field with the length cap', () => {
    const field = one(render('codeInput'), 'input');
    expect(field.getAttribute('inputmode')).toBe('numeric');
    expect(field.getAttribute('autocomplete')).toBe('one-time-code');
    expect(field.getAttribute('maxlength')).toBe('4');
  });

  it('PageHeader with a Breadcrumb: an h1 and the current crumb', () => {
    const doc = render('pageHeader');
    expect(one(doc, 'h1').textContent).toBe('Users');
    expect(one(doc, 'nav').getAttribute('aria-label')).toBe('Breadcrumb');
    expect(one(doc, '[aria-current="page"]').textContent).toBe('Users');
    expect(one(doc, 'nav a').getAttribute('href')).toBe('/');
  });

  it('EmptyState, StatusBadge and Alert carry their roles and tones', () => {
    expect(one(render('emptyState'), '.lw-empty-state').getAttribute('role')).toBe('status');
    expect(classes(one(render('statusBadge'), '.lw-status-badge'))).toContain('lw-status-badge--success');
    const alert = one(render('alert'), '.lw-alert');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(classes(alert)).toContain('lw-alert--warning');
  });

  it('Timeline: an ordered list with a time element per event', () => {
    const doc = render('timeline');
    expect(one(doc, 'ol').getAttribute('aria-label')).toBe('History');
    const times = Array.from(doc.querySelectorAll('time'));
    expect(times.map((t) => [t.getAttribute('datetime'), t.textContent])).toEqual([
      ['2026-11-13T09:00:00.000Z', '09:00'],
      ['2026-11-13T10:00:00.000Z', '10:00'],
    ]);
    expect(classes(doc.querySelectorAll('li')[1] as Element)).toContain('lw-timeline__item--success');
  });

  it('StatCard: a section labelled by its label, with a hidden icon tile, busy while loading', () => {
    const doc = render('statCard');
    const card = one(doc, 'section.lw-stat-card');
    expect(byId(doc, card.getAttribute('aria-labelledby')).textContent).toBe('Revenue');
    expect(one(doc, '.lw-stat-card__value').textContent).toBe('1,200');
    const icon = one(doc, '.lw-stat-card__icon');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(icon.querySelector('svg')?.getAttribute('data-glyph')).toBe('revenue');
    const loading = one(render('statCardLoading'), 'section.lw-stat-card');
    expect(loading.getAttribute('aria-busy')).toBe('true');
    expect(loading.querySelector('.lw-stat-card__value')).toBeNull();
  });

  it('RelativeTime: the words from the clock and the exact time in dateTime', () => {
    const time = one(render('relativeTime'), 'time');
    expect(time.textContent).toBe('5 minutes ago');
    expect(time.getAttribute('datetime')).toBe('2026-11-13T11:55:00.000Z');
  });

  it('Pager: a window of pages with the current one marked', () => {
    const doc = render('pager');
    const pages = Array.from(doc.querySelectorAll('.lw-pager__item[aria-label]')).map((b) => b.textContent);
    expect(pages).toEqual(['1', '4', '5', '6', '10']);
    expect(one(doc, '[aria-current="page"]').getAttribute('aria-label')).toBe('Page 5');
    expect(doc.querySelectorAll('.lw-pager__gap')).toHaveLength(2);
  });

  it('Stepper, CodePanel, TableSkeleton and Spinner render their structure', () => {
    expect(one(render('stepper'), '[aria-current="step"]').textContent).toBe('2Plan');
    const panel = render('codePanel');
    expect(one(panel, 'code').textContent).toBe('curl -X POST /v1/users');
    expect(one(panel, '.lw-copy-button').textContent).toBe('Copy');
    expect(render('tableSkeleton').querySelectorAll('.lw-table-skeleton__cell')).toHaveLength(6);
    expect(one(render('spinner'), '.lw-spinner').getAttribute('aria-label')).toBe('Saving');
  });

  it('Card with actions and a description, and InfoTooltip with a name', () => {
    const doc = render('cardActions');
    expect(one(doc, '.lw-card__actions button').textContent).toBe('Export');
    expect(one(doc, '.lw-card__description').textContent).toBe('This month');
    expect(one(render('infoTooltip'), 'button').getAttribute('aria-label')).toBe('More information');
  });
});
