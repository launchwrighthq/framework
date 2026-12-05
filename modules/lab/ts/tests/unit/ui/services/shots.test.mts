import { describe, expect, it } from 'vitest';
import { cellUrl, NO_STATE, shotName } from '../../../../src/ui/services/shots.mts';

const cell = { variant: 'a', state: 'empty', device: 'phone', platform: 'telegram' };

describe('shotName', () => {
  it('names a shot by variant, state, device and platform', () => {
    expect(shotName(cell)).toBe('a-empty-phone-telegram.webp');
  });
});

describe('cellUrl', () => {
  it('opens the frame of a cell in the light theme', () => {
    expect(cellUrl('http://lab.test/', 'pricing', cell)).toBe('http://lab.test/lab/cell/pricing/a?device=phone&platform=telegram&theme=light&state=empty');
  });

  it('leaves the state out for a variant without states', () => {
    expect(cellUrl('http://lab.test', 'pricing', { ...cell, state: NO_STATE })).toBe('http://lab.test/lab/cell/pricing/a?device=phone&platform=telegram&theme=light');
  });
});
