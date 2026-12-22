// Both kits render each component to a string on the server (solid-js/web renderToString and
// react-dom/server). The same assertions run on both: roles, ARIA attributes and kit classes.
import { JSDOM } from 'jsdom';
import { createElement, Fragment } from 'react';
import { renderToString as reactToString } from 'react-dom/server';
import { renderToString as solidToString } from 'solid-js/web';
import { describe, expect, it } from 'vitest';
import { SHEET_SIZES } from '../support/cases.mts';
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

  it('Button: a leading icon before the text, hidden from assistive technology', () => {
    const button = one(render('buttonIcon'), 'button');
    const icon = one(button.ownerDocument, 'button > svg');
    expect(button.firstElementChild).toBe(icon);
    expect(classes(icon)).toContain('lucide-plus');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(button.textContent).toBe('New item');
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
    const select = one(doc, '.lw-select__control > select');
    expect(classes(one(doc, '.lw-select__control > svg'))).toEqual(expect.arrayContaining(['lw-select__chevron', 'lucide-chevron-down']));
    expect(one(doc, 'label').getAttribute('for')).toBe(select.id);
    const options = Array.from(select.querySelectorAll('option'));
    expect(options.map((o) => o.textContent)).toEqual(['Pick one', 'Free', 'Pro', 'Team']);
    expect(options[0]?.hasAttribute('disabled')).toBe(true);
    expect(options[3]?.hasAttribute('disabled')).toBe(true);
  });

  it('Select: an error sets aria-invalid and describes the select with an announced message', () => {
    const doc = render('selectError');
    const select = one(doc, 'select');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(select.getAttribute('aria-describedby')).toBe('plan-error');
    const error = one(doc, '#plan-error');
    expect(classes(error)).toEqual(['lw-select__error']);
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.textContent).toBe('Choose a plan');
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

  it('Count: a grouped number in a neutral badge, with the unit for assistive technology only', () => {
    const doc = render('countLabel');
    expect(doc.body.textContent).toBe('1,284 projects');
    expect(classes(one(doc, 'span'))).toEqual(['lw-badge', 'lw-badge--neutral', 'lw-count']);
    expect(one(doc, '.lw-count__label').textContent).toBe(' projects');
    expect(render('countZero').body.textContent).toBe('0');
    expect(render('countGerman').body.textContent).toBe('1.284');
    expect(render('countPageLocale').body.textContent).toBe('1.284');
  });

  it('Count: a hidden placeholder for null and nothing for undefined', () => {
    const doc = render('countLoading');
    const placeholder = one(doc, '.lw-skeleton.lw-count--loading');
    expect(placeholder.getAttribute('aria-hidden')).toBe('true');
    expect(doc.body.textContent).toBe('');
    expect(render('countNone').body.children).toHaveLength(0);
  });

  it('Tabs: the count follows the label in the name of the tab', () => {
    const tabs = Array.from(render('tabCounts').querySelectorAll('[role="tab"]'));
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Active 1,240', 'Paused 0', 'Archived', 'Plain']);
    expect(tabs.map((tab) => tab.querySelectorAll('.lw-count--loading').length)).toEqual([0, 0, 1, 0]);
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
    expect(classes(one(doc, '.lw-sheet__close > svg'))).toContain('lucide-x');
  });

  it('Sheet: a size class on the left and right sides, none on the bottom side and none by default', () => {
    const sheets = Array.from(render('sheetSizes').querySelectorAll('[role="dialog"]'));
    expect(sheets.map((sheet) => classes(sheet).slice(1))).toEqual([
      ...SHEET_SIZES.map((size) => ['lw-sheet--right', `lw-sheet--${size}`]),
      ['lw-sheet--left', 'lw-sheet--lg'],
      ['lw-sheet--bottom'],
      ['lw-sheet--right'],
    ]);
  });

  it('SheetActions: a row in the form of a sheet with its children in order', () => {
    const row = one(render('sheetActions'), '.lw-sheet__body > form > .lw-sheet__actions');
    expect(classes(row)).toEqual(['lw-sheet__actions', 'mine']);
    expect(Array.from(row.children).map((el) => el.textContent)).toEqual(['Step 1 of 2', 'Save']);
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
    const separators = doc.querySelectorAll('.lw-breadcrumb__item > svg.lw-breadcrumb__separator');
    expect([separators.length, separators[0]?.getAttribute('aria-hidden')]).toEqual([1, 'true']);
  });

  it('EmptyState, StatusBadge and Alert carry their roles and tones', () => {
    const empty = one(render('emptyState'), '.lw-empty-state');
    expect(empty.getAttribute('role')).toBe('status');
    const icon = one(empty.ownerDocument, '.lw-empty-state > .lw-empty-state__icon:first-child');
    expect([icon.getAttribute('aria-hidden'), icon.querySelector('svg') === null]).toEqual(['true', false]);
    expect(classes(one(render('statusBadge'), '.lw-status-badge'))).toContain('lw-status-badge--success');
    const alert = one(render('alert'), '.lw-alert');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(classes(alert)).toContain('lw-alert--warning');
    expect(classes(one(alert.ownerDocument, '.lw-alert > svg:first-child'))).toEqual(expect.arrayContaining(['lw-alert__icon', 'lucide-triangle-exclamation-point']));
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

  it('Stepper, CodePanel and Spinner render their structure', () => {
    expect(one(render('stepper'), '[aria-current="step"]').textContent).toBe('2Plan');
    const panel = render('codePanel');
    expect(one(panel, 'code').textContent).toBe('curl -X POST /v1/users');
    expect(one(panel, '.lw-copy-button').textContent).toBe('Copy');
    expect(one(render('spinner'), '.lw-spinner').getAttribute('aria-label')).toBe('Saving');
  });

  it('TableSkeleton: rows inside the tbody, one bar per column, an end bar and a blank cell', () => {
    const body = one(render('tableSkeleton'), 'table > tbody.lw-table-skeleton');
    expect(body.getAttribute('aria-hidden')).toBe('true');
    const rows = Array.from(body.querySelectorAll('tr.lw-table-skeleton__row'));
    expect(rows).toHaveLength(2);
    const cells = Array.from((rows[0] as Element).querySelectorAll('td.lw-table-skeleton__cell'));
    expect(cells.map((c) => classes(c).includes('lw-table-skeleton__cell--end'))).toEqual([false, true, false]);
    expect(cells.map((c) => c.querySelectorAll('.lw-skeleton.lw-table-skeleton__bar').length)).toEqual([1, 1, 0]);
    const counted = render('tableSkeletonCount');
    expect(counted.querySelectorAll('tbody > tr')).toHaveLength(8);
    expect(counted.querySelectorAll('tbody > tr:first-child > td')).toHaveLength(3);
  });

  it('ListSkeleton: a busy list of rows, each a label bar, a value bar and a track', () => {
    const doc = render('listSkeleton');
    const list = one(doc, '.lw-list-skeleton');
    expect(list.getAttribute('aria-busy')).toBe('true');
    const rows = Array.from(list.querySelectorAll('.lw-list-skeleton__row'));
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.getAttribute('aria-hidden')).toBe('true');
      expect(Array.from(row.children).map((c) => classes(c).find((n) => n.startsWith('lw-list-skeleton__')))).toEqual([
        'lw-list-skeleton__label',
        'lw-list-skeleton__value',
        'lw-list-skeleton__track',
      ]);
    }
    expect(list.textContent).toBe('');
  });

  it('ChartSkeleton: the axis, ghost bars, tick bars and legend chips at the chart height, with no text', () => {
    const chart = one(render('chartSkeleton'), '.lw-chart-skeleton');
    expect(classes(chart)).toContain('lw-chart-skeleton--bars');
    expect(chart.getAttribute('aria-busy')).toBe('true');
    expect(one(chart.ownerDocument, '.lw-chart-skeleton__plot').getAttribute('style')).toContain('160px');
    expect(chart.querySelectorAll('.lw-chart-skeleton__grid > .lw-chart-skeleton__line')).toHaveLength(5);
    expect(chart.querySelectorAll('span.lw-chart-skeleton__ghost')).toHaveLength(30);
    expect(chart.querySelectorAll('.lw-chart-skeleton__ticks > .lw-chart-skeleton__tick')).toHaveLength(6);
    expect(chart.querySelectorAll('.lw-chart-skeleton__chip')).toHaveLength(4);
    expect(chart.textContent).toBe('');
  });

  it('ChartSkeleton: a ghost line, a ghost funnel and a bare spark', () => {
    const line = one(render('chartSkeletonLine'), '.lw-chart-skeleton');
    expect(line.querySelector('path.lw-chart-skeleton__ghost')).not.toBeNull();
    expect(one(line.ownerDocument, '.lw-chart-skeleton__plot').getAttribute('style')).toContain('240px');
    expect(line.querySelectorAll('.lw-chart-skeleton__chip')).toHaveLength(3);
    const funnel = one(render('chartSkeletonFunnel'), '.lw-chart-skeleton');
    expect(funnel.querySelectorAll('polygon.lw-chart-skeleton__ghost')).toHaveLength(4);
    expect(funnel.querySelector('.lw-chart-skeleton__grid')).toBeNull();
    const spark = one(render('chartSkeletonSpark'), '.lw-chart-skeleton');
    expect(spark.querySelector('.lw-chart-skeleton__legend')).toBeNull();
    expect(spark.querySelector('.lw-chart-skeleton__ticks')).toBeNull();
    expect(spark.querySelector('path.lw-chart-skeleton__ghost')).not.toBeNull();
  });

  it('MapSkeleton: the land paths in the view box of the map, or one block without them', () => {
    const map = one(render('mapSkeleton'), '.lw-map-skeleton');
    expect(map.getAttribute('aria-busy')).toBe('true');
    const svg = one(map.ownerDocument, 'svg.lw-map-skeleton__svg');
    expect(svg.getAttribute('viewBox')).toBe('0 0 960 470');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(Array.from(svg.querySelectorAll('path.lw-map-skeleton__land')).map((p) => p.getAttribute('d'))).toEqual(['M0 0L10 0L10 10Z', 'M20 20L30 20L30 30Z']);
    const block = one(render('mapSkeletonBlock'), 'svg.lw-map-skeleton__svg');
    expect(block.querySelectorAll('rect.lw-map-skeleton__land')).toHaveLength(1);
  });

  it('BlockSkeleton: one hidden block at the height of the content', () => {
    const doc = render('blockSkeleton');
    expect(one(doc, '.lw-block-skeleton').getAttribute('aria-busy')).toBe('true');
    const block = one(doc, '.lw-block-skeleton__block');
    expect(classes(block)).toContain('lw-skeleton');
    expect(block.getAttribute('aria-hidden')).toBe('true');
    expect(block.getAttribute('style')).toContain('96px');
  });

  it('Card refreshing: busy, with the refreshing modifier and a hidden progress bar', () => {
    const doc = render('cardRefreshing');
    const card = one(doc, 'section.lw-card');
    expect(classes(card)).toContain('lw-card--refreshing');
    expect(card.getAttribute('aria-busy')).toBe('true');
    expect(one(doc, '.lw-card__progress').getAttribute('aria-hidden')).toBe('true');
    expect(one(doc, '.lw-card__body').textContent).toBe('42 calls');
    expect(render('card').querySelector('.lw-card__progress')).toBeNull();
  });

  it('Card with actions and a description, and InfoTooltip with a name', () => {
    const doc = render('cardActions');
    expect(one(doc, '.lw-card__actions button').textContent).toBe('Export');
    expect(one(doc, '.lw-card__description').textContent).toBe('This month');
    const info = one(render('infoTooltip'), 'button');
    expect(info.getAttribute('aria-label')).toBe('More information');
    expect([info.textContent, classes(one(info.ownerDocument, 'button > svg'))]).toEqual(['', expect.arrayContaining(['lucide-info'])]);
  });
});
