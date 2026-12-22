import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/progress-bar.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/progress-bar.tsx';

describe.each(serverKits(solidCases, reactCases))('ProgressBar (%s kit)', (_kit, render) => {
  it('is a progressbar with its value, its value text and its name', () => {
    const bar = one(render('progressBar'), '[role="progressbar"]');
    expect(['aria-valuenow', 'aria-valuetext', 'aria-label'].map((name) => bar.getAttribute(name))).toEqual(['72', '72%', 'Upload']);
  });

  it('cuts the label in the fill ink to the width of the fill', () => {
    const doc = render('progressBar');
    expect(one(doc, '.lw-progress-bar__label--filled').getAttribute('style')).toMatch(/clip-path:\s*inset\(0 28% 0 0\)/);
  });

  it('holds a value past 100 at 100', () => {
    expect(one(render('over'), '.lw-progress-bar--warn').getAttribute('aria-valuenow')).toBe('100');
  });

  it('has no value and draws no label while the share is unknown', () => {
    const doc = render('indeterminate');
    const bar = one(doc, '.lw-progress-bar--indeterminate');
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
    expect([bar.getAttribute('aria-label'), bar.textContent]).toEqual(['Working', '']);
  });
});
