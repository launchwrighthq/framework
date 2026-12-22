import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/stepper.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/stepper.tsx';

describe.each(serverKits(solidCases, reactCases))('Stepper (%s kit)', (_kit, render) => {
  const states = (name: string): string[] => Array.from(render(name).querySelectorAll('li')).map((li) => li.className.replaceAll('lw-stepper__step', '').trim());

  it('marks the done steps that the caller names, in any order', () => {
    expect(states('done')).toEqual(['--current', '', '--done']);
  });

  it('shows the message of a failed step', () => {
    expect(states('failed')).toEqual(['--done', '--failed', '--current']);
    expect(one(render('failed'), '.lw-stepper__note').textContent).toBe('The card was refused.');
  });

  it('is busy at the running step, which is still the current one', () => {
    const doc = render('running');
    expect(states('running')).toEqual(['--done', '--current --running', '']);
    const step = one(doc, '[aria-busy="true"]');
    expect([step.getAttribute('aria-current'), step.querySelector('.lw-spinner') === null]).toEqual(['step', false]);
    expect(one(doc, 'ol').className).toBe('lw-stepper lw-stepper--vertical');
  });
});
