import { COLOR_ROLES } from '@launchwrighthq/ui/theme';
import { describe, expect, it } from 'vitest';
import { CONSOLE_CSS } from '../../../../src/react/index.mts';

function rule(selector: string): string {
  const line = CONSOLE_CSS.split('\n').find((l) => l.startsWith(`${selector} {`));
  if (line === undefined) throw new Error(`CONSOLE_CSS has no rule for ${selector}`);
  return line;
}

describe('CONSOLE_CSS', () => {
  it('names only colour roles that the token pipeline declares', () => {
    const roles = new Set<string>(COLOR_ROLES);
    const used = [...new Set((CONSOLE_CSS.match(/--lw-color-[a-z0-9-]+/g) ?? []).map((v) => v.slice('--lw-color-'.length)))];
    expect(used.filter((role) => !roles.has(role))).toEqual([]);
  });

  it('colours the change badge, the release banner and the impersonation bar with status roles', () => {
    expect(rule('.lw-console-compare[data-good="true"]')).toContain('var(--lw-color-success)');
    expect(rule('.lw-console-compare[data-good="false"]')).toContain('var(--lw-color-danger)');
    expect(rule('.lw-console-banner')).toContain('var(--lw-color-info-container)');
    expect(rule('.lw-console-impersonation')).toContain('var(--lw-color-danger-container)');
  });

  it('makes each scroll box the containing block of its absolute children', () => {
    const narrow = CONSOLE_CSS.slice(CONSOLE_CSS.indexOf('@media (max-width: 1024px)'));
    const bare = narrow.split('\n').find((l) => l.trim().startsWith('.lw-console-page table:not(.lw-console-scroll > table) {'));
    const boxes = { '.lw-console-scroll': rule('.lw-console-scroll'), 'a table with no scroll box, under 1024 px': bare ?? '' };
    const open = Object.entries(boxes).filter(([, css]) => !(css.includes('overflow-x: auto') && css.includes('position: relative')));
    expect(open.map(([name]) => name)).toEqual([]);
  });

  it('wraps every control row and clips a table cell on one line', () => {
    const rows = ['.lw-console-actions', '.lw-console-range', '.lw-console-grid-toolbar', '.lw-console-grid-tools', '.lw-console-pager', '.lw-console-pager-steps'];
    expect(rows.filter((selector) => !rule(selector).includes('flex-wrap: wrap'))).toEqual([]);
    const cell = rule('.lw-console-table td');
    expect([cell.includes('text-overflow: ellipsis'), cell.includes('wrap')]).toEqual([true, false]);
    expect(rule('.lw-console-grid .lw-console-table td')).toContain('white-space: nowrap');
  });

  it('clips the text box of a cell and never the row menu box', () => {
    // The row menu list hangs out of its cell, so a clip on the menu root hides every item.
    const clipped = CONSOLE_CSS.split('\n').filter((l) => /\.lw-console-table td[^{]*> :is\(div, p\) \{/.test(l));
    expect(clipped).toEqual(['.lw-console-grid .lw-console-table td:not(.lw-console-row-actions) > :is(div, p) { overflow: hidden; text-overflow: ellipsis; }']);
    expect(rule('.lw-console-table .lw-console-row-actions')).toContain('overflow: visible');
  });

  it('never cuts a header cell', () => {
    const headers = CONSOLE_CSS.split('\n').filter((l) => /(^|, )\.lw-console-table th[ ,{]/.test(l));
    expect(headers.filter((l) => l.includes('text-overflow') || l.includes('overflow: hidden'))).toEqual([]);
  });

  it('fades the old rows of a refetch and draws a 2 px progress bar', () => {
    expect(rule('.lw-console-table tbody[data-stale="true"]')).toContain('opacity: .6');
    expect(rule('.lw-console-grid-progress')).toContain('height: 2px');
  });

  it('narrows the sidebar to 64 px in rail mode above the drawer width only', () => {
    const wide = CONSOLE_CSS.slice(CONSOLE_CSS.indexOf('@media (min-width: 1025px)'));
    expect(wide.split('\n').find((l) => l.trim().startsWith('.lw-console[data-rail="true"] {'))).toContain('--lw-console-sidebar-width: 64px');
    expect(CONSOLE_CSS).toContain('grid-template-columns: var(--lw-console-sidebar-width) minmax(0, 1fr)');
    const narrow = CONSOLE_CSS.slice(CONSOLE_CSS.indexOf('@media (max-width: 1024px)'));
    expect(narrow).toContain('.lw-console-rail-button { display: none; }');
  });

  it('keeps the footer under a scrolling nav', () => {
    expect(rule('.lw-console-nav')).toContain('flex: 1 1 auto');
    expect(rule('.lw-console-nav')).toContain('overflow-y: auto');
    expect(rule('.lw-console-operator')).toContain('flex: none');
  });

  it('sets the measured token values on the nav, the title, the grid and the controls', () => {
    // The values are the computed styles of the reference console, measured at 1440 x 900.
    expect(rule('.lw-console-nav a, .lw-console-nav-parent')).toContain('padding: 8px 12px; border: 0; border-radius: var(--lw-console-radius); background: transparent; color: inherit; font: 500 14px/20px');
    expect(rule('.lw-console-title')).toContain('font-weight: 500');
    expect(rule('.lw-console-table th, .lw-console-page table:not([class]) th')).toContain('height: var(--lw-console-row); padding-top: 0; padding-bottom: 0; font-size: 12px; font-weight: 600; color: var(--lw-console-head-text)');
    const tokens = CONSOLE_CSS.split('\n')
      .filter((l) => l.startsWith('.lw-console {') || l.startsWith(':root {'))
      .join(' ');
    for (const value of ['--lw-console-radius: 12px', '--lw-console-card-radius: 20px', '--lw-console-row: 48px', '--lw-console-input-line: light-dark(#878787', '--lw-console-head-text: light-dark(#595959', '--lw-console-ink: light-dark(#0a0a0a']) {
      expect(tokens).toContain(value);
    }
    expect(rule('.lw-console-grid-toolbar :is(.lw-button, .lw-input__field, .lw-select__field, .lw-toggle-group__item)')).toContain('height: 32px');
    expect(rule(':where(.lw-console) :is(.lw-card, .lw-stat-card):not(x)')).toContain('padding: 20px; border-radius: var(--lw-console-card-radius); box-shadow: var(--lw-console-card-shadow)');
  });

  it('takes the accent from the theme and never names a blue', () => {
    expect(rule('.lw-console-nav a[aria-current="page"], .lw-console-nav-parent[data-active="true"]')).toContain('color: var(--lw-console-chrome-accent)');
    expect(CONSOLE_CSS).toContain('--lw-console-chrome-accent: var(--lw-sidebar-accent, color-mix(in srgb, var(--lw-color-primary) 72%, var(--lw-console-chrome-strong)))');
    expect(CONSOLE_CSS.match(/#(1a40c2|3b5bdb|2563eb|3b82f6)\b/gi)).toBeNull();
  });

  it('gives each part that the module pages draw a rule', () => {
    const parts = [
      'card-row',
      'dns-record',
      'facts',
      'device',
      'device-icon',
      'pills',
      'leaf-areas',
      'leaf-area',
      'recent',
      'chart-card',
      'map-card',
      'checklist',
      'person-link',
      'form-dialog',
      'toolbar',
    ];
    const ruled = (part: string): boolean => new RegExp(`\\.lw-console-${part}(?![a-z0-9-])[^\\n{]*\\{`).test(CONSOLE_CSS);
    expect(parts.filter((part) => !ruled(part))).toEqual([]);
  });

  it('draws the copy button beside an id as an icon with a hidden label', () => {
    // The label names the whole id, which is wider than a phone.
    expect(rule('.lw-console-cell-copy .lw-copy-button')).toContain('width: 32px; padding: 0; gap: 0; font-size: 0;');
  });

  it('puts the cards of a two-column row side by side above 1024 px only', () => {
    const wide = CONSOLE_CSS.split('@media (min-width: 1025px) {').slice(1).map((block) => block.slice(0, block.indexOf('\n}')));
    expect(wide.filter((block) => block.includes('.lw-console-card-row[data-columns="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }'))).toHaveLength(1);
    expect(rule('.lw-console-card-row')).toContain('grid-template-columns: minmax(0, 1fr)');
  });

  it('moves the header items to a row of their own under 1024 px', () => {
    const narrow = CONSOLE_CSS.slice(CONSOLE_CSS.indexOf('@media (max-width: 1024px)'));
    const line = narrow.split('\n').find((l) => l.startsWith('  .lw-console-header-items {'));
    expect(line).toContain('flex: 1 0 100%');
    expect(narrow).toContain('.lw-console-tools { display: contents; }');
  });

  it('gives each console button a pressed state, a hover and a transition that reduced motion stops', () => {
    const buttons = ['.lw-console-icon-button', '.lw-console-theme button', '.lw-console-row-menu .lw-menu__trigger', '.lw-console-rail-button', '.lw-console-chips .lw-toggle-group__item', '.lw-console-calendar-day', '.lw-console-chip-remove'];
    const lines = CONSOLE_CSS.split('\n');
    const has = (selector: string, state: string): boolean => lines.some((l) => l.split(' {')[0]?.split(', ').some((s) => s.trim() === `${selector}:${state}`));
    expect(buttons.filter((selector) => !has(selector, 'active'))).toEqual([]);
    expect(rule('.lw-console-theme button:not([aria-pressed="true"]):hover')).toContain('var(--lw-color-surface-container)');
    const pressed = ['.lw-console-rail-button, .lw-console-operator .lw-console-icon-button', '.lw-console-icon-button, .lw-console-theme button', '.lw-console-row-menu .lw-menu__trigger'];
    const moves = pressed.map((selector) => lines.some((l) => l.startsWith(`${selector} { transition:`) && l.includes('transform 120ms ease')));
    expect(moves).toEqual(pressed.map(() => true));
    const reduced = CONSOLE_CSS.split('@media (prefers-reduced-motion: reduce) {').slice(1).map((block) => block.slice(0, block.indexOf('\n}')));
    const stopped = ['.lw-console-rail-button:active', '.lw-console-icon-button:active', '.lw-console-row-menu .lw-menu__trigger:active'];
    expect(stopped.filter((selector) => !reduced.some((block) => block.split('\n').some((l) => l.includes(selector) && l.includes('transform: none'))))).toEqual([]);
  });

  it('draws the focus ring of a sort header as a box shadow', () => {
    // `--lw-focus-ring` is a box-shadow value, which `outline` refuses: the browser then draws no ring.
    expect(rule('.lw-console-sort:focus-visible')).toContain('box-shadow: var(--lw-focus-ring)');
  });
});
