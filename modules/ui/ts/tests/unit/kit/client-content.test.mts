import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/client-content.tsx';
import { byId, one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/client-content.tsx';

describe.each(serverKits(solidCases, reactCases))('Countdown (%s kit)', (_kit, render) => {
  it('draws one box per unit and says the time in words', () => {
    const doc = render('boxes');
    expect([...doc.querySelectorAll('.lw-countdown__box')].map((box) => box.textContent)).toEqual(['02days', '04hours', '03minutes', '04seconds']);
    expect(one(doc, '[role="timer"]').getAttribute('aria-label')).toBe('Sale ends in 2 days, 4 hours, 3 minutes, 4 seconds');
  });

  it('draws the pill in one line', () => {
    const timer = one(render('pill'), '[role="timer"]');
    expect([timer.textContent, timer.classList.contains('lw-countdown--pill')]).toEqual(['02:04:07', true]);
  });

  it('shows the end text when the time is over, and nothing without an end', () => {
    expect([render('over').body.textContent, render('none').body.textContent]).toEqual(['Over', '']);
  });
});

describe.each(serverKits(solidCases, reactCases))('CheckMark, FitText and Divider (%s kit)', (_kit, render) => {
  it('names a check mark that has a label, and hides one that has none', () => {
    const [paid, muted] = [...render('marks').querySelectorAll('.lw-check-mark')];
    expect([paid?.getAttribute('role'), paid?.getAttribute('aria-label'), paid?.getAttribute('aria-hidden')]).toEqual(['img', 'Paid', null]);
    expect([muted?.getAttribute('role'), muted?.getAttribute('aria-hidden')]).toEqual([null, 'true']);
  });

  it('writes the whole line of the fitted text', () => {
    expect(one(render('fitText'), '.lw-fit-text').textContent).toBe('Your order is on its way');
  });

  it('draws a separator without a label, and the label in the line with one', () => {
    const doc = render('dividers');
    expect(doc.querySelectorAll('[role="separator"], hr')).toHaveLength(1);
    expect(one(doc, '.lw-divider--start > .lw-divider__label').textContent).toBe('or');
  });
});

describe.each(serverKits(solidCases, reactCases))('ListRow, Accordion and AppLoader (%s kit)', (_kit, render) => {
  it('draws a row as a button, a link or plain text, with its action beside it', () => {
    const doc = render('rows');
    expect(['button', 'link', 'dead', 'text'].map((id) => byId(doc, id).tagName)).toEqual(['BUTTON', 'A', 'A', 'DIV']);
    expect([byId(doc, 'link').getAttribute('href'), byId(doc, 'dead').getAttribute('href'), byId(doc, 'dead').getAttribute('aria-disabled')]).toEqual(['/help', null, 'true']);
    expect(['.lw-list-row__chevron', '#button + .lw-list-row__action i'].map((selector) => doc.querySelectorAll(selector).length)).toEqual([2, 1]);
  });

  it('puts each header of the accordion in a heading that names its panel', () => {
    const doc = render('accordion');
    const headers = [...doc.querySelectorAll('h2 > button')];
    expect(headers.map((header) => header.getAttribute('aria-expanded'))).toEqual(['true', 'false', 'false']);
    const panels = headers.map((header) => byId(doc, header.getAttribute('aria-controls')));
    expect(panels.map((panel) => [panel.hasAttribute('hidden'), panel.getAttribute('role')])).toEqual([
      [false, 'region'],
      [true, 'region'],
      [true, 'region'],
    ]);
    expect(panels[0]?.getAttribute('aria-labelledby')).toBe(headers[0]?.id);
  });

  it('writes the loader in the server render only for a wait without a delay', () => {
    const doc = render('loaderNow');
    const shown = one(doc, '[role="status"]');
    expect([shown.getAttribute('data-phase'), one(doc, '.lw-app-loader__label').textContent]).toEqual(['shown', 'Loading']);
    expect(shown.className).toBe('lw-app-loader lw-app-loader--box lw-app-loader--cover');
    expect(one(render('loaderIdle'), '[role="status"]').childElementCount).toBe(0);
  });
});
