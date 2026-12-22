import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/client-controls.tsx';
import { byId, one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/client-controls.tsx';

describe.each(serverKits(solidCases, reactCases))('Chip and ChoiceTile (%s kit)', (_kit, render) => {
  it('draws a chip as a button, a link or plain text', () => {
    const doc = render('chips');
    const drawn = ['on', 'off', 'text', 'link', 'dead'].map((id) => {
      const el = byId(doc, id);
      return [el.tagName, el.getAttribute('aria-pressed'), el.getAttribute('aria-current'), el.getAttribute('href'), el.getAttribute('aria-disabled')];
    });
    expect(drawn).toEqual([
      ['BUTTON', 'true', null, null, null],
      ['BUTTON', 'false', null, null, null],
      ['SPAN', null, null, null, null],
      ['A', null, 'true', '/recipes', null],
      ['A', null, null, null, 'true'],
    ]);
  });

  it('adds the class of the skin, the icon and the end', () => {
    const doc = render('chips');
    expect([...byId(doc, 'text').classList]).toEqual(['lw-chip', 'lw-chip--spicy']);
    expect([byId(doc, 'on').querySelector('.lw-chip__icon b') !== null, one(doc, '.lw-chip__end').textContent]).toEqual([true, '12']);
  });

  it('names the group of tiles, and makes a tile the label of its input', () => {
    const doc = render('tiles');
    const row = one(doc, '[role="group"]');
    expect([row.getAttribute('aria-label'), row.getAttribute('style')]).toEqual(['Source', expect.stringContaining('repeat(3,')]);
    expect(one(doc, 'button').getAttribute('aria-pressed')).toBe('true');
    expect(one(doc, 'label > #file + .lw-choice-tile__icon + .lw-choice-tile__label').textContent).toBe('File');
  });
});

describe.each(serverKits(solidCases, reactCases))('OptionRow (%s kit)', (_kit, render) => {
  it('makes the choices radios of one name in a named radiogroup', () => {
    const doc = render('languages');
    const radios = [...doc.querySelectorAll('input[type="radio"]')];
    const names = radios.map((radio) => radio.getAttribute('name'));
    expect(one(doc, '[role="radiogroup"]').getAttribute('aria-label')).toBe('Language');
    expect([names.length, names[0] === names[1], names[0] !== null && names[0] !== '']).toEqual([2, true, true]);
    expect(radios.map((radio) => radio.hasAttribute('checked'))).toEqual([true, false]);
  });

  it('draws the other kinds as a button, a link or plain text', () => {
    const doc = render('settings');
    expect(['open', 'action', 'fact', 'link', 'control'].map((id) => byId(doc, id).tagName)).toEqual(['BUTTON', 'BUTTON', 'DIV', 'A', 'DIV']);
    expect([byId(doc, 'action').hasAttribute('disabled'), byId(doc, 'action').classList.contains('lw-option-row--danger')]).toEqual([true, true]);
    expect([one(doc, '#open .lw-option-row__value').textContent, doc.querySelectorAll('#control .lw-option-row__control i').length]).toEqual(['English', 1]);
  });
});

describe.each(serverKits(solidCases, reactCases))('Slider, PickerField and the segmented look (%s kit)', (_kit, render) => {
  it('labels the range input and says the formatted value', () => {
    const doc = render('slider');
    const field = byId(doc, 'volume');
    expect([field.getAttribute('type'), field.getAttribute('aria-valuetext'), one(doc, 'label').getAttribute('for')]).toEqual(['range', '25 %', 'volume']);
    expect([one(doc, '.lw-slider__value').textContent, one(doc, '.lw-slider__scale').textContent]).toEqual(['25 %', 'QuietLoud']);
    expect(one(doc, '.lw-slider__fill').getAttribute('style')).toContain('25%');
  });

  it('names the picker by its label and its value', () => {
    const doc = render('pickerField');
    const field = byId(doc, 'city');
    const name = (field.getAttribute('aria-labelledby') ?? '').split(' ').map((id) => byId(doc, id).textContent);
    expect(name).toEqual(['City', 'Lisbon']);
    expect([field.getAttribute('aria-haspopup'), field.getAttribute('aria-expanded')]).toEqual(['dialog', 'false']);
    expect(byId(doc, field.getAttribute('aria-describedby')).textContent).toBe('Your pickup point');
  });

  it('shows the placeholder and the error of an empty picker, and keeps a zero', () => {
    const doc = render('pickerEmpty');
    expect([one(doc, '.lw-picker-field__value--empty').textContent, one(doc, '[role="alert"]').textContent]).toEqual(['Pick a city', 'Pick a city first.']);
    expect(one(render('pickerZero'), '.lw-picker-field__value').textContent).toBe('0');
  });

  it('gives the toggle group its segmented look and its full width', () => {
    const group = one(render('segmented'), '[role="group"]');
    expect([group.classList.contains('lw-toggle-group--segmented'), group.classList.contains('lw-toggle-group--full')]).toEqual([true, true]);
  });
});
