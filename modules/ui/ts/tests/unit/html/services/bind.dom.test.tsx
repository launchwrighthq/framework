// The HTML binding on plain markup in jsdom: what each `data-lw` element does, and what `bind` and
// its release keep and take off.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bind, KitMarkupError, type MenuSelect, type TabsChange } from '../../../../src/html/index.mts';
import { openOverlayCount } from '../../../../src/services/overlay-stack.mts';
import { isScrollLocked } from '../../../../src/services/scroll-lock.mts';
import { PAGE } from '../../../support/html.mts';

let page: HTMLElement;
let releases: Array<() => void>;

beforeEach(() => {
  page = document.createElement('main');
  document.body.append(page);
  releases = [];
});

afterEach(() => {
  for (const release of releases) release();
  page.remove();
});

/** Puts markup on the page and binds it. */
function show(html: string): () => void {
  page.innerHTML = html;
  const release = bind(page);
  releases.push(release);
  return release;
}

function $<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.body.querySelector<T>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${document.body.innerHTML}`);
  return el;
}

const has = (selector: string): boolean => document.body.querySelector(selector) !== null;

function press(key: string): void {
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/** A real press focuses the button first. */
function click(selector: string): void {
  $(selector).focus();
  $(selector).click();
}

function row(label: string): HTMLElement {
  const found = [...page.querySelectorAll<HTMLElement>('.lw-menu__item')].find((el) => el.querySelector('.lw-menu__label')?.textContent === label);
  if (found === undefined) throw new Error(`no row ${label}`);
  return found;
}

describe('data-lw="dialog"', () => {
  it('opens with the focus on the first field, locks the page and gives the focus back on Escape', () => {
    show(PAGE.dialog);
    click('#open-dialog');
    expect($('[role="dialog"]').getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe($('#project-name'));
    expect(isScrollLocked()).toBe(true);
    press('Escape');
    expect(has('[role="dialog"]')).toBe(false);
    expect(document.activeElement).toBe($('#open-dialog'));
    expect(isScrollLocked()).toBe(false);
  });

  it('closes on a data-lw-close control, on the close button and on the scrim', () => {
    show(PAGE.dialog);
    for (const control of ['#cancel', '.lw-dialog__close', '.lw-dialog__backdrop']) {
      click('#open-dialog');
      expect(has('.lw-dialog')).toBe(true);
      $(control).click();
      expect(has('.lw-dialog')).toBe(false);
    }
  });

  it('keeps a typed text over a close and puts the content back into the page markup', async () => {
    show(PAGE.dialog);
    click('#open-dialog');
    $<HTMLInputElement>('#project-name').value = 'Borealis';
    press('Escape');
    await vi.waitFor(() => expect($('#project-name').closest('dialog')?.id).toBe('rename'));
    click('#open-dialog');
    expect($<HTMLInputElement>('.lw-dialog #project-name').value).toBe('Borealis');
  });

  it('refuses a button whose dialog is not bound', () => {
    page.innerHTML = '<dialog id="plain"></dialog><button type="button" data-lw-open="plain">Open</button>';
    releases.push(bind(page));
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent): void => {
      event.preventDefault();
      errors.push(event.error);
    };
    window.addEventListener('error', onError);
    releases.push(() => window.removeEventListener('error', onError));
    click('[data-lw-open]');
    expect(errors).toEqual([expect.any(KitMarkupError)]);
  });
});

describe('data-lw="sheet"', () => {
  it('opens on its side with its size and closes on Escape', () => {
    show(PAGE.sheet);
    click('#open-sheet');
    expect($('[role="dialog"]').className).toBe('lw-sheet lw-sheet--left lw-sheet--lg');
    expect(document.activeElement).toBe($('#query'));
    press('Escape');
    expect(has('.lw-sheet')).toBe(false);
  });
});

describe('data-lw-confirm', () => {
  /** Logs each submit that reaches the page, with the button that sent it. */
  function submits(): string[] {
    const log: string[] = [];
    $('#delete').addEventListener('submit', (event) => {
      event.preventDefault();
      log.push((event as SubmitEvent).submitter?.id ?? 'none');
    });
    return log;
  }

  it('holds the submit, starts on Cancel and sends the form once after the answer', () => {
    show(PAGE.confirm);
    const log = submits();
    click('#submit');
    expect(log).toEqual([]);
    expect($('[role="alertdialog"] h2').textContent).toBe('Delete 3 rows?');
    expect(document.activeElement?.textContent).toBe('Cancel');
    $('.lw-button--danger').click();
    expect(log).toEqual(['submit']);
    expect(has('[role="alertdialog"]')).toBe(false);
  });

  it.each(['Cancel', 'Escape'])('sends nothing after %s', (way) => {
    show(PAGE.confirm);
    const log = submits();
    click('#submit');
    if (way === 'Escape') press('Escape');
    else $('.lw-button--ghost').click();
    expect(log).toEqual([]);
    expect(has('[role="alertdialog"]')).toBe(false);
  });

  it('keeps the confirm button off until the phrase is typed', () => {
    show(PAGE.confirm.replace('data-lw-danger', 'data-lw-confirm-phrase="atlas"'));
    click('#submit');
    const field = $<HTMLInputElement>('.lw-input__field');
    expect(document.activeElement).toBe(field);
    expect($('.lw-input__label').textContent).toBe('Type atlas to confirm');
    const button = $<HTMLButtonElement>('.lw-button--primary');
    expect(button.disabled).toBe(true);
    field.value = 'atlas';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(button.disabled).toBe(false);
  });
});

describe('data-lw="menu"', () => {
  function selections(): MenuSelect[] {
    const log: MenuSelect[] = [];
    page.addEventListener('lw:select', (event) => log.push((event as CustomEvent<MenuSelect>).detail));
    return log;
  }

  it('opens with a key, moves by the arrows and by a letter, and closes on Escape', () => {
    show(PAGE.menu);
    $('.lw-menu__trigger').focus();
    press('ArrowDown');
    expect(document.activeElement).toBe(row('Edit'));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('Assign to'));
    press('d');
    expect(document.activeElement).toBe(row('Delete'));
    press('Escape');
    expect($('.lw-menu__list').hidden).toBe(true);
    expect(document.activeElement).toBe($('.lw-menu__trigger'));
  });

  it('presses the row that Enter chooses, so a handler of the page runs once', () => {
    show(PAGE.menu);
    const log = selections();
    const onClick = vi.fn();
    row('Edit').addEventListener('click', onClick);
    $('.lw-menu__trigger').focus();
    press('ArrowDown');
    press('Enter');
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(log).toEqual([{ value: 'edit', checked: null }]);
    click('.lw-menu__trigger');
    row('Edit').click();
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(log).toHaveLength(2);
  });

  it('opens a sub-menu with ArrowRight and moves the check of a radio row', () => {
    show(PAGE.menu);
    const log = selections();
    $('.lw-menu__trigger').focus();
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowRight');
    expect(row('Assign to').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(row('Dana'));
    press('ArrowDown');
    press(' ');
    expect([row('Dana'), row('Ilya')].map((el) => el.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(log).toEqual([{ value: 'ilya', checked: true }]);
    press('ArrowLeft');
    expect(document.activeElement).toBe(row('Assign to'));
  });

  it('turns a check row on and keeps the menu open on a click', () => {
    show(PAGE.menu);
    const log = selections();
    click('.lw-menu__trigger');
    row('Reminders').click();
    expect(row('Reminders').querySelector('.lw-menu__mark svg')).not.toBeNull();
    expect(log).toEqual([{ value: 'reminders', checked: true }]);
    expect($('.lw-menu__list').hidden).toBe(false);
  });

  it('gives the reason of an unavailable row and chooses nothing', () => {
    show(PAGE.menu);
    const log = selections();
    click('.lw-menu__trigger');
    press('r');
    press('r');
    expect(document.activeElement).toBe(row('Refund'));
    expect($('.lw-menu [role="tooltip"]').hidden).toBe(false);
    press('Enter');
    expect(log).toEqual([]);
  });

  it('closes on a press outside', () => {
    show(PAGE.menu);
    click('.lw-menu__trigger');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect($('.lw-menu__trigger').getAttribute('aria-expanded')).toBe('false');
  });
});

describe('data-lw="tabs"', () => {
  const shown = (): string[] => [...page.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter((el) => !el.hidden).map((el) => el.textContent ?? '');

  it('starts on the marked tab, follows the keys past a disabled tab and tells the page', () => {
    show(PAGE.tabs);
    const log: string[] = [];
    page.addEventListener('lw:change', (event) => log.push((event as CustomEvent<TabsChange>).detail.value));
    expect(shown()).toEqual(['Second']);
    $('[aria-selected="true"]').focus();
    press('ArrowRight');
    expect(shown()).toEqual(['First']);
    expect(document.activeElement?.textContent).toBe('Overview');
    expect(log).toEqual(['overview']);
  });

  it('refuses a tab list with a missing panel', () => {
    expect(() => show(PAGE.tabs.replace('<div class="lw-tabs__panel">Third</div>', ''))).toThrow(KitMarkupError);
    expect(window.lw).toBeUndefined();
  });
});

describe('the small overlays', () => {
  it('shows a tooltip on focus and hides it on Escape', () => {
    show(PAGE.tooltip);
    $('#export').focus();
    const bubble = $('[role="tooltip"]');
    expect(bubble.hidden).toBe(false);
    expect($('#export').getAttribute('aria-describedby')).toBe(bubble.id);
    press('Escape');
    expect(bubble.hidden).toBe(true);
  });

  it('opens a popover on a press and closes it on Escape, on a press outside and on data-lw-close', () => {
    show(PAGE.popover);
    const panel = $('.lw-popover__panel');
    const closers: Array<() => void> = [() => press('Escape'), () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })), () => $('#done').click()];
    for (const close of closers) {
      click('.lw-popover__trigger');
      expect(panel.hidden).toBe(false);
      expect(openOverlayCount()).toBe(1);
      close();
      expect(panel.hidden).toBe(true);
      expect(openOverlayCount()).toBe(0);
    }
    expect(document.activeElement).toBe($('.lw-popover__trigger'));
  });

  it('folds a collapsible open and shut', () => {
    show(PAGE.collapsible);
    const trigger = $('.lw-collapsible__trigger');
    trigger.click();
    expect([trigger.getAttribute('aria-expanded'), $('.lw-collapsible__panel').hidden]).toEqual(['true', false]);
    trigger.click();
    expect([trigger.getAttribute('aria-expanded'), $('.lw-collapsible__panel').hidden]).toEqual(['false', true]);
  });
});

describe('data-lw="date-range"', () => {
  const button = (name: string): HTMLElement => {
    const found = [...page.querySelectorAll('button')].find((el) => el.textContent === name);
    if (found === undefined) throw new Error(`no button ${name}`);
    return found;
  };
  const value = (): FormDataEntryValue | null => new FormData($<HTMLFormElement>('#report')).get('period');
  const trigger = '.lw-date-range-filter__trigger';

  it('takes the place of the input and writes the picked days as from/to on Apply only', () => {
    show(PAGE.dateRange);
    expect($('#period').hidden).toBe(true);
    expect($(trigger).textContent).toBe('Created: 1 Dec to 14 Dec 2026Berlin');
    const onChange = vi.fn();
    page.addEventListener('change', onChange);
    click(trigger);
    expect((document.activeElement as HTMLElement).dataset['day']).toBe('2026-12-14');
    $('[data-day="2026-12-03"]').click();
    $('[data-day="2026-12-05"]').click();
    expect(onChange).not.toHaveBeenCalled();
    button('Apply').click();
    expect(value()).toBe('2026-12-02T23:00:00.000Z/2026-12-05T23:00:00.000Z');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect($(trigger).textContent).toContain('3 Dec to 5 Dec 2026');
    expect(document.activeElement).toBe($(trigger));
  });

  it('writes an empty value for the option all and shows its name', () => {
    show(PAGE.dateRange);
    click(trigger);
    button('All time').click();
    button('Apply').click();
    expect(value()).toBe('');
    expect($(trigger).textContent).toContain('All time');
  });

  it('moves the focus and the month by the keyboard', () => {
    show(PAGE.dateRange);
    click(trigger);
    press('PageDown');
    expect((document.activeElement as HTMLElement).dataset['day']).toBe('2027-01-14');
    press('Home');
    expect((document.activeElement as HTMLElement).dataset['day']).toBe('2027-01-11');
    press('Escape');
    expect(has('.lw-calendar')).toBe(false);
    expect(document.activeElement).toBe($(trigger));
  });

  it('follows a value that the page writes and a reset of the form', async () => {
    show(PAGE.dateRange);
    const input = $<HTMLInputElement>('#period');
    input.value = '2026-11-30T23:00:00.000Z/2026-12-01T23:00:00.000Z';
    input.dispatchEvent(new Event('change'));
    expect($(trigger).textContent).toContain('1 Dec 2026');
    $<HTMLFormElement>('#report').reset();
    await vi.waitFor(() => expect($(trigger).textContent).toContain('1 Dec to 14 Dec 2026'));
  });
});

describe('window.lw.toast', () => {
  it('shows the text in the region with the role of its tone', () => {
    show('');
    window.lw?.toast({ tone: 'error', text: 'The import failed.' });
    window.lw?.toast({ text: 'Saved.' });
    expect($('.lw-toast--error').getAttribute('role')).toBe('alert');
    expect($('.lw-toast--neutral .lw-toast__message').textContent).toBe('Saved.');
    $('.lw-toast--error .lw-toast__close').click();
    expect(has('.lw-toast--error')).toBe(false);
    expect(has('.lw-toast--neutral')).toBe(true);
  });

  it('moves the region clear of an open dialog', () => {
    show(PAGE.dialog);
    click('#open-dialog');
    expect($('.lw-toast__region').classList.contains('lw-toast__region--clear')).toBe(true);
    press('Escape');
    expect($('.lw-toast__region').classList.contains('lw-toast__region--clear')).toBe(false);
  });
});

describe('bind', () => {
  it('keeps one set of handlers when it runs twice on one root', () => {
    show(PAGE.collapsible + PAGE.popover + PAGE.menu + PAGE.confirm);
    releases.push(bind(page));
    $('.lw-collapsible__trigger').click();
    expect($('.lw-collapsible__panel').hidden).toBe(false);
    $('.lw-popover__trigger').click();
    expect($('.lw-popover__panel').hidden).toBe(false);
    const chosen = vi.fn();
    page.addEventListener('lw:select', chosen);
    $('.lw-menu__trigger').click();
    row('Edit').click();
    expect(chosen).toHaveBeenCalledTimes(1);
    $('#submit').click();
    expect(page.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
    expect(document.querySelectorAll('.lw-toast__region')).toHaveLength(1);
  });

  it('wires the markup that came in after the first call', () => {
    show(PAGE.popover);
    page.insertAdjacentHTML('beforeend', PAGE.collapsible);
    releases.push(bind(page));
    $('.lw-collapsible__trigger').click();
    expect($('.lw-collapsible__panel').hidden).toBe(false);
  });

  it('takes off every listener that it added', () => {
    const live = new Set<string>();
    const names = new Map<unknown, number>();
    const keyOf = (target: EventTarget, type: string, listener: unknown): string => {
      for (const part of [target, listener]) if (!names.has(part)) names.set(part, names.size);
      return `${type} ${names.get(target)} ${names.get(listener)}`;
    };
    const add = vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(function (this: EventTarget, type, listener, options) {
      if (this instanceof AbortSignal) return;
      const key = keyOf(this, type, listener);
      live.add(key);
      if (typeof options === 'object') options.signal?.addEventListener('abort', () => undefined);
      if (typeof options === 'object' && options.signal) signals.push([options.signal, key]);
    });
    const remove = vi.spyOn(EventTarget.prototype, 'removeEventListener').mockImplementation(function (this: EventTarget, type, listener) {
      live.delete(keyOf(this, type, listener));
    });
    const signals: Array<[AbortSignal, string]> = [];
    releases.push(() => {
      add.mockRestore();
      remove.mockRestore();
    });
    const release = show(Object.values(PAGE).join(''));
    const bound = [...page.querySelectorAll('[data-lw], [data-lw-open], [data-lw-confirm]')];
    expect(live.size).toBeGreaterThan(bound.length);
    release();
    for (const [signal, key] of signals) if (signal.aborted) live.delete(key);
    // The elements that the binding drew left the page with their listeners.
    const onPage = [...live].filter((key) => [...names].some(([part, id]) => part instanceof Node && part.isConnected && key.split(' ')[1] === String(id)));
    expect(onPage).toEqual([]);
  });

  it('leaves the markup still after the release, with nothing open and no toast call', () => {
    const release = show(PAGE.dialog + PAGE.menu + PAGE.collapsible + PAGE.dateRange);
    click('#open-dialog');
    release();
    expect([openOverlayCount(), isScrollLocked()]).toEqual([0, false]);
    expect($('#project-name').closest('dialog')?.id).toBe('rename');
    click('#open-dialog');
    $('.lw-menu__trigger').click();
    $('.lw-collapsible__trigger').click();
    expect([has('[role="dialog"]'), $('.lw-menu__list').hidden, $('.lw-collapsible__panel').hidden]).toEqual([false, true, true]);
    expect([$('#period').hidden, has('.lw-date-range-filter'), has('.lw-toast__region')]).toEqual([false, false, false]);
    expect(window.lw).toBeUndefined();
  });

  it('keeps an element wired until each call that bound it is released', () => {
    const first = show(PAGE.collapsible);
    const second = bind(page);
    first();
    first();
    $('.lw-collapsible__trigger').click();
    expect($('.lw-collapsible__panel').hidden).toBe(false);
    second();
    $('.lw-collapsible__trigger').click();
    expect($('.lw-collapsible__panel').hidden).toBe(false);
  });

  it('draws the words of the options in place of the English ones', () => {
    page.innerHTML = PAGE.confirm;
    releases.push(bind(page, { text: { cancel: 'Abbrechen' } }));
    click('#submit');
    expect($('.lw-button--ghost').textContent).toBe('Abbrechen');
  });

  it.each([
    ['an unknown kind', '<div data-lw="carousel"></div>'],
    ['a dialog without a title', '<dialog data-lw="dialog"></dialog>'],
    ['a dialog of an unknown size', '<dialog data-lw="dialog" data-lw-title="A" data-lw-size="huge"></dialog>'],
    ['a menu without a list', '<div data-lw="menu"><button class="lw-menu__trigger">A</button></div>'],
    ['a range input without a name', '<input data-lw="date-range" />'],
    ['a range input with a value of one instant', '<input data-lw="date-range" aria-label="A" value="2026-12-01T00:00:00Z" />'],
  ])('refuses %s and names the element', (_what, html) => {
    expect(() => show(html)).toThrow(/^<\w+/);
    expect(has('.lw-toast__region')).toBe(false);
  });
});
