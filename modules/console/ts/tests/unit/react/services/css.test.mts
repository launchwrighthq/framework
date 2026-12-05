import { COLOR_ROLES } from '@launchwrighthq/ui';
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
    const cell = rule('.lw-console-table th, .lw-console-table td');
    expect([cell.includes('text-overflow: ellipsis'), cell.includes('wrap')]).toEqual([true, false]);
  });

  it('moves the header items to a row of their own under 1024 px', () => {
    const narrow = CONSOLE_CSS.slice(CONSOLE_CSS.indexOf('@media (max-width: 1024px)'));
    const line = narrow.split('\n').find((l) => l.trim().startsWith('.lw-console-header-items {'));
    expect(line).toContain('flex: 1 0 100%');
    expect(narrow).toContain('.lw-console-tools { display: contents; }');
  });
});
