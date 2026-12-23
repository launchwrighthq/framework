// The host platform, the drag of a sheet and the context menu, in both kits.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { log } from '../../support/cases.mts';
import { fakeHost, host } from '../../support/host.mts';
import { kitsOf, press } from '../../support/kits.mts';
import { drag, pointer } from '../../support/pointer.mts';
import { cases as reactCases } from '../../support/react/client-kit.tsx';
import { cases as solidCases } from '../../support/solid/client-kit.tsx';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  log.length = 0;
  host.current = fakeHost();
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
  document.documentElement.removeAttribute('dir');
});

const $ = (selector: string): HTMLElement => {
  const el = container.querySelector<HTMLElement>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
};
const count = (selector: string): number => container.querySelectorAll(selector).length;
const click = (selector: string): Promise<void> => act(async () => $(selector).click());
const back = (): Promise<void> => act(async () => host.current.back());

/** Shows the sheet panel at the size of a phone sheet. */
function sizeSheet(): HTMLElement {
  const panel = $('.lw-sheet');
  Object.defineProperties(panel, { offsetWidth: { value: 400 }, offsetHeight: { value: 400 } });
  return panel;
}

/** Right clicks an element. Answers whether the page may show the menu of the browser. */
async function rightClick(selector: string): Promise<boolean> {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 50 });
  await act(async () => void $(selector).dispatchEvent(event));
  return !event.defaultPrevented;
}

describe.each(kitsOf(solidCases, reactCases))('%s kit on a host', (_kit, mount) => {
  it('fires the selection haptic of a button and a toggle that ask for it', async () => {
    unmount = await mount('haptics', container);
    await click('.still');
    await click('.off');
    expect(host.current.haptics).toEqual([]);
    await click('.felt');
    await click('[role="switch"]');
    expect([host.current.haptics, log]).toEqual([['selection', 'selection'], ['still', 'felt']]);
  });

  it('clicks a button with a haptic when no host is there', async () => {
    unmount = await mount('noHost', container);
    await click('.felt');
    expect(log).toEqual(['felt']);
  });

  it('writes the insets of the host to the page, follows a change, and puts the theme values back', async () => {
    const { style } = document.documentElement;
    unmount = await mount('haptics', container);
    expect(style.getPropertyValue('--lw-inset-top')).toBe('max(env(safe-area-inset-top, 0px), 46px)');
    host.current.setInsets({ top: 90 });
    expect(style.getPropertyValue('--lw-inset-top')).toContain('90px');
    unmount();
    unmount = undefined;
    expect(style.getPropertyValue('--lw-inset-top')).toBe('');
  });

  it('closes an open sheet on the back button of the host, and then goes back on the page', async () => {
    unmount = await mount('hostSheet', container);
    await back();
    expect([count('.lw-sheet'), log]).toEqual([0, ['close']]);
    await back();
    expect(log).toEqual(['close', 'page back']);
    unmount();
    unmount = undefined;
    expect(host.current.waiting()).toBe(0);
  });

  it('calls onBack of a sheet for the host button and for its own button, and keeps the sheet open', async () => {
    unmount = await mount('hostSteps', container);
    await back();
    await click('.lw-sheet__back');
    expect([count('.lw-sheet'), log]).toEqual([1, ['step back', 'step back']]);
  });

  it('keeps the host under an inner provider that has none', async () => {
    unmount = await mount('innerProvider', container);
    await back();
    expect(log).toEqual(['page back']);
  });
});

describe.each(kitsOf(solidCases, reactCases))('%s kit sheet drag', (_kit, mount) => {
  it('closes a bottom sheet that a finger pulls down past a third of its height', async () => {
    unmount = await mount('drag', container);
    const panel = sizeSheet();
    await drag($('#text'), [200, 300], [200, 500], { hold: true });
    expect(panel.style.translate).toMatch(/^0px 1[0-9]{2}px$/);
    await pointer($('#text'), 'pointerup', [200, 500], 1001);
    expect([count('.lw-sheet'), log, panel.dataset['thrown']]).toEqual([0, ['close'], 'down']);
  });

  it('takes a sheet home after a short drag', async () => {
    unmount = await mount('drag', container);
    const panel = sizeSheet();
    await drag($('#text'), [200, 300], [200, 360]);
    expect([count('.lw-sheet'), panel.style.translate, log]).toEqual([1, 'none', []]);
  });

  it('drags with the mouse at the head only', async () => {
    unmount = await mount('drag', container);
    sizeSheet();
    await drag($('#text'), [200, 300], [200, 500], { type: 'mouse' });
    expect(log).toEqual([]);
    await drag($('.lw-sheet__title'), [200, 300], [200, 500], { type: 'mouse' });
    expect(log).toEqual(['close']);
  });

  it('does not move a sheet without drag', async () => {
    unmount = await mount('noDrag', container);
    sizeSheet();
    await drag($('#text'), [200, 300], [200, 500]);
    expect(log).toEqual([]);
  });

  it('closes with a swipe from the leading edge, which is the right one in a right-to-left page', async () => {
    unmount = await mount('drag', container);
    sizeSheet();
    const { innerWidth } = window;
    await drag($('#text'), [innerWidth - 5, 300], [innerWidth - 305, 300]);
    expect(log).toEqual([]);
    $('.lw-sheet').style.direction = 'rtl';
    await drag($('#text'), [innerWidth - 5, 300], [innerWidth - 305, 300]);
    expect(log).toEqual(['close']);
  });

  it('closes a right sheet to the right', async () => {
    unmount = await mount('dragRight', container);
    const panel = sizeSheet();
    await drag($('#text'), [200, 300], [400, 300]);
    expect([log, panel.dataset['thrown']]).toEqual([['close'], 'right']);
  });
});

describe.each(kitsOf(solidCases, reactCases))('%s kit context menu', (_kit, mount) => {
  const open = (): boolean => count('[role="menu"]:not([hidden])') === 1;

  it('opens on a right click in place of the menu of the browser, with a name and no trigger button', async () => {
    unmount = await mount('contextMenu', container);
    expect([open(), count('.lw-menu__trigger')]).toEqual([false, 0]);
    expect(await rightClick('#area')).toBe(false);
    expect([open(), $('[role="menu"]').getAttribute('aria-label')]).toEqual([true, 'Row actions']);
  });

  it('chooses a row with the keyboard and gives the focus back', async () => {
    unmount = await mount('contextMenu', container);
    $('#before').focus();
    await rightClick('#area');
    await press('ArrowDown');
    await press('Enter');
    expect([open(), log, document.activeElement?.id]).toEqual([false, ['delete'], 'before']);
  });

  it('closes on a press on its own area', async () => {
    unmount = await mount('contextMenu', container);
    await rightClick('#area');
    await pointer($('#area'), 'pointerdown', [5, 5], 0, 'mouse');
    expect(open()).toBe(false);
  });
});
