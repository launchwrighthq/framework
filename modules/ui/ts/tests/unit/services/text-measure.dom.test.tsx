import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { growField } from '../../../src/services/auto-grow.mts';
import { fitText } from '../../../src/services/fit-text.mts';

let box: HTMLElement;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
});
afterEach(() => box.remove());

/** A line of `width` px at 20 px in a parent of 200 px. jsdom has no layout, so the width follows the font size here. */
function line(width: number): HTMLElement {
  const el = box.appendChild(document.createElement('span'));
  box.style.fontSize = '20px';
  Object.defineProperty(el, 'clientWidth', { value: 200 });
  Object.defineProperty(el, 'scrollWidth', { get: () => (width / 20) * parseFloat(el.style.fontSize || '20') });
  return el;
}

describe('fitText', () => {
  it('leaves a line that fits', () => {
    const el = line(180);
    fitText(el, 0.8);
    expect([el.style.fontSize, el.style.whiteSpace]).toEqual(['', '']);
  });

  it('shrinks a line to its box', () => {
    const el = line(220);
    fitText(el, 0.8);
    const size = parseFloat(el.style.fontSize);
    expect([el.scrollWidth <= 200, size > 17, el.style.whiteSpace]).toEqual([true, true, '']);
  });

  it('wraps a line that is still too wide at the smallest font', () => {
    const el = line(400);
    fitText(el, 0.8);
    expect([el.style.fontSize, el.style.whiteSpace]).toEqual(['16px', 'normal']);
  });
});

/** A text area whose text is `text` px high, with lines of 20 px. */
function field(text: number): HTMLTextAreaElement {
  const el = box.appendChild(document.createElement('textarea'));
  el.style.cssText = 'line-height: 20px; padding: 8px 0; border: 1px solid';
  Object.defineProperty(el, 'scrollHeight', { value: text + 16 });
  return el;
}

describe('growField', () => {
  it('follows the text between the least and the most lines', () => {
    const drawn = [20, 60, 400].map((text) => {
      const el = field(text);
      growField(el, { min: 2, max: 4 });
      return [el.style.height, el.style.overflowY];
    });
    expect(drawn).toEqual([
      ['58px', 'hidden'],
      ['78px', 'hidden'],
      ['98px', 'auto'],
    ]);
  });

  it('leaves the height to the stylesheet while the field is not laid out', () => {
    const el = field(-16);
    growField(el, { min: 1, max: 4 });
    expect([el.style.height, box.style.minHeight]).toEqual(['', '']);
  });
});
