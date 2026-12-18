import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { checkIcon, Icon, ICON_ALIASES, ICON_NAMES, ICONS, isConsoleIcon, lucideName } from '../../../../src/react/index.mts';

afterEach(cleanup);

describe('Icon', () => {
  it('draws the lucide icon of a registered name with its name on the svg', () => {
    const { container } = render(<Icon name="radar" size={20} />);
    const svg = container.querySelector('svg');
    expect([svg?.getAttribute('data-icon'), svg?.getAttribute('width'), svg?.getAttribute('aria-hidden')]).toEqual(['radar', '20', 'true']);
    expect(svg?.querySelectorAll('path, circle').length).toBeGreaterThan(0);
  });

  it('draws an old name of the hand-drawn set as its lucide icon', () => {
    const { container } = render(<Icon name="dashboard" />);
    expect(container.querySelector('svg')?.getAttribute('data-icon')).toBe(ICON_ALIASES.dashboard);
  });

  it('draws an empty box of the same size for no name', () => {
    const { container } = render(<Icon name={undefined} size={16} />);
    const svg = container.querySelector('svg');
    expect([svg?.getAttribute('width'), svg?.childElementCount]).toEqual(['16', 0]);
  });

  it('refuses a name outside the set with a code instead of a dot', () => {
    // A JavaScript caller skips the type check, so the name reaches the runtime.
    expect(() => render(<Icon name={'sparkle-dot' as 'radar'} />)).toThrow(expect.objectContaining({ code: 'console.icon.unknown' }));
  });
});

describe('the icon set', () => {
  it('maps every alias to a lucide name of the set', () => {
    expect(Object.values(ICON_ALIASES).filter((name) => !ICON_NAMES.includes(name))).toEqual([]);
    expect(Object.keys(ICONS).length).toBe(ICON_NAMES.length + Object.keys(ICON_ALIASES).length);
  });

  it('tells a registered name from an unknown one', () => {
    expect([isConsoleIcon('users'), isConsoleIcon('card'), isConsoleIcon('cards'), isConsoleIcon(3)]).toEqual([true, true, false, false]);
    expect(lucideName('card')).toBe('credit-card');
    expect(() => checkIcon('cards', 'Console page /x')).toThrow('Console page /x: "cards" is not a console icon.');
  });
});
