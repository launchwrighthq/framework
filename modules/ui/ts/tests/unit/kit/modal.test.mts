// The markup of Dialog, Sheet and the confirm list, in the server render of both kits.
import { describe, expect, it } from 'vitest';
import { KIT_CSS } from '../../../src/index.mts';
import { cases as reactCases } from '../../support/react/modal.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/modal.tsx';

const names = (el: Element): string[] => el.className.split(' ');

describe.each(serverKits(solidCases, reactCases))('%s kit', (_kit, render) => {
  it('Dialog: takes the class of its size, lg by default', () => {
    expect(names(one(render('small'), '[role="dialog"]'))).toContain('lw-dialog--sm');
    expect(names(one(render('plain'), '[role="dialog"]'))).toContain('lw-dialog--lg');
  });

  it('Dialog: has a close button with the word of the kit text', () => {
    expect(one(render('plain'), '.lw-dialog__close').getAttribute('aria-label')).toBe('Close');
    expect(one(render('localized'), '.lw-dialog__close').getAttribute('aria-label')).toBe('Schliessen');
  });

  it('Dialog: keeps its three parts in the body that scrolls, under the title', () => {
    const body = one(render('parts'), '.lw-dialog__body');
    expect([...body.children].map((el) => el.className)).toEqual(['lw-dialog__subheader', 'lw-dialog__content', 'lw-dialog__footer']);
    expect(body.previousElementSibling?.className).toBe('lw-dialog__header');
  });

  it('Sheet: a top sheet has no width class, and a left sheet takes its size', () => {
    expect(names(one(render('top'), '[role="dialog"]'))).toEqual(['lw-sheet', 'lw-sheet--top']);
    expect(names(one(render('wide'), '[role="dialog"]'))).toEqual(['lw-sheet', 'lw-sheet--left', 'lw-sheet--3xl']);
  });

  it('ConfirmDialog: draws each row of the list, and no close button', () => {
    const doc = render('list');
    const rows = [...doc.querySelectorAll('.lw-confirm__row')].map((row) => [...row.children].map((el) => el.textContent));
    expect(rows).toEqual([['INV-1', 'Northwind Studio'], ['INV-2', 'Blue Harbor Ltd'], ['INV-3', 'Atelier Morel'], ['INV-4', 'Kato Design'], ['INV-5']]);
    expect(doc.querySelector('.lw-dialog__close')).toBeNull();
  });

  it('ConfirmDialog: Tab reaches the list only when it scrolls', () => {
    expect(one(render('list'), '.lw-confirm__list').getAttribute('tabindex')).toBe('0');
    expect(one(render('shortList'), '.lw-confirm__list').hasAttribute('tabindex')).toBe(false);
  });
});

describe('the motion of a modal', () => {
  it('takes the motion of the theme and stops under reduced motion', () => {
    for (const name of ['dialog', 'sheet']) {
      expect(KIT_CSS).toContain(`animation: lw-${name}-fade var(--lw-motion, 200ms) var(--lw-ease-out, ease-out)`);
      const off = KIT_CSS.split('\n').find((line) => line.startsWith(`  .lw-${name}__backdrop, .lw-${name},`));
      expect(off).toContain(`.lw-${name}__backdrop[data-state="closed"] > .lw-${name} { animation: none; }`);
    }
  });
});
