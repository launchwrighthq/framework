import { describe, expect, it } from 'vitest';
import { fleetMode, MAX_RENT, parseFleet, parseRent, rentCounts } from '../../../src/services/fleet-mode.mts';

/** The modules of a project whose module gpu has a fleet hook. */
const GPU = ['gpu'];

describe('fleetMode', () => {
  it('serves the fleet when an enabled module has a fleet hook', () => {
    expect(fleetMode(GPU, {})).toBe('serve');
  });

  it('turns the fleet off without a module with a fleet hook', () => {
    expect(fleetMode([], {})).toBe('off');
  });

  it('takes the option over dev.fleet.mode and dev.fleet.mode over the default', () => {
    expect([fleetMode(GPU, { fleet: 'off' }, { mode: 'local' }), fleetMode(GPU, {}, { mode: 'local' })]).toEqual(['off', 'local']);
  });

  it('rents when --rent names a pool', () => {
    expect(fleetMode(GPU, { rent: { speech: 1 } })).toBe('rent');
  });

  it('keeps dev.fleet.rent alone from renting', () => {
    expect(fleetMode(GPU, {}, { rent: { speech: 1 } })).toBe('serve');
  });

  it('refuses --rent with another --fleet mode', () => {
    expect(() => fleetMode(GPU, { fleet: 'local', rent: { speech: 1 } })).toThrow(expect.objectContaining({ code: 'dev.fleet.mode' }));
  });

  it('refuses a fleet mode without a module with a fleet hook', () => {
    expect(() => fleetMode([], { fleet: 'serve' })).toThrow(expect.objectContaining({ code: 'dev.fleet.mode' }));
  });
});

describe('parseRent', () => {
  it('reads a host count per pool', () => {
    expect(parseRent('speech=1, chat=2')).toEqual({ speech: 1, chat: 2 });
  });

  it.each(['speech', 'speech=0', `speech=${MAX_RENT + 1}`, 'Speech=1'])('refuses the item %s with dev.fleet.pool', (text) => {
    expect(() => parseRent(text)).toThrow(expect.objectContaining({ code: 'dev.fleet.pool' }));
  });
});

describe('parseFleet', () => {
  it('refuses a word that is no fleet mode', () => {
    expect(parseFleet('local')).toBe('local');
    expect(() => parseFleet('cloud')).toThrow(expect.objectContaining({ code: 'dev.fleet.mode' }));
  });
});

describe('rentCounts', () => {
  it('takes --rent over dev.fleet.rent in rent mode', () => {
    expect(rentCounts('rent', { rent: { speech: 2 } }, { rent: { chat: 1 } })).toEqual({ speech: 2 });
    expect(rentCounts('rent', {}, { rent: { chat: 1 } })).toEqual({ chat: 1 });
  });

  it('gives no count outside rent mode', () => {
    expect(rentCounts('local', {}, { rent: { chat: 1 } })).toEqual({});
  });

  it('refuses rent mode without a pool and a config count outside the bounds', () => {
    expect(() => rentCounts('rent', {}, {})).toThrow(expect.objectContaining({ code: 'dev.fleet.pool' }));
    expect(() => rentCounts('rent', {}, { rent: { chat: MAX_RENT + 1 } })).toThrow(expect.objectContaining({ code: 'dev.fleet.pool' }));
  });
});
