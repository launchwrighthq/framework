import { describe, expect, it } from 'vitest';
import { readSwitches, shownStates, switchPatch, uiChoices } from '../../../../../src/app/services/ui/switches.mts';
import { readyDetail as ready } from '../../../../support/lab-api.mts';

describe('readSwitches', () => {
  it('opens on phone and desktop on web with every variant when the query is empty', () => {
    const s = readSwitches(new URLSearchParams(), ready());
    expect(s).toEqual({ mode: 'grid', variants: ['current', 'a'], devices: ['phone', 'desktop'], platform: 'web', theme: 'light', locale: 'en', states: [], focus: 'current' });
  });

  it('takes the first view from meta.json ui', () => {
    const detail = ready();
    detail.meta.ui = { devices: ['tablet'], platforms: ['telegram'], states: ['empty', 'default'] };
    const s = readSwitches(new URLSearchParams(), detail);
    expect([s.devices, s.platform, s.states]).toEqual([['tablet'], 'telegram', ['empty', 'default']]);
  });

  it('turns on every state that the variant files name when meta.json names none', () => {
    const s = readSwitches(new URLSearchParams(), ready(), { current: ['empty', 'many'], a: ['many', 'long'] });
    expect(s.states).toEqual(['empty', 'many', 'long']);
  });

  it('keeps the known states of the query in the order of the choices', () => {
    const s = readSwitches(new URLSearchParams('state=long,zz,empty'), ready(), { current: ['empty', 'many'], a: ['long'] });
    expect(s.states).toEqual(['empty', 'long']);
  });

  it('keeps the known values of the query and drops the unknown ones', () => {
    const query = new URLSearchParams('mode=focus&variants=a,zz&device=desktop,watch&platform=pwa&theme=dark&variant=a');
    const s = readSwitches(query, ready());
    expect([s.mode, s.variants, s.devices, s.platform, s.theme, s.focus]).toEqual(['focus', ['a'], ['desktop'], 'pwa', 'dark', 'a']);
  });
});

describe('uiChoices', () => {
  it('lists the found states once each in the order of the variants', () => {
    expect(uiChoices(ready(), { a: ['many', 'long'], current: ['empty', 'many'] }).states).toEqual(['empty', 'many', 'long']);
  });

  it('takes the states of meta.json ui over the found states', () => {
    const detail = ready();
    detail.meta.ui = { states: ['many', 'empty'] };
    expect(uiChoices(detail, { current: ['empty', 'one', 'many'] }).states).toEqual(['many', 'empty']);
  });
});

describe('shownStates', () => {
  const switches = readSwitches(new URLSearchParams(), ready(), { current: ['empty', 'many', 'long'] });

  it('shows the states on that the variant has', () => {
    expect(shownStates(switches, ['long', 'empty'])).toEqual(['empty', 'long']);
  });

  it('shows one frame with no state for a variant whose states are not known', () => {
    expect([shownStates(switches, undefined), shownStates(switches, [])]).toEqual([[''], ['']]);
  });
});

describe('switchPatch', () => {
  it('writes each changed switcher under its query key', () => {
    expect(switchPatch({ variants: ['a', 'b'], devices: ['phone'], states: ['empty', 'many'], focus: 'b', mode: 'focus' })).toEqual({
      variants: 'a,b',
      device: 'phone',
      state: 'empty,many',
      variant: 'b',
      mode: 'focus',
    });
  });
});
