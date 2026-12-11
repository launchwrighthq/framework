import { describe, expect, it } from 'vitest';
import { devCommands } from '../../src/index.mts';

/** The commands never build a context here: registration needs none. */
const specs = devCommands(async () => {
  throw new Error('no context in this test');
});

describe('devCommands', () => {
  it('registers lw dev and its subcommands as visible commands', () => {
    expect(specs.filter((s) => s.hidden !== true).map((s) => s.name)).toEqual([
      'dev',
      'dev ps',
      'dev stop',
      'dev status',
      'dev reload',
      'dev restart',
      'dev logs',
      'dev services up',
      'dev services down',
      'dev services status',
      'dev services logs',
      'dev tunnel open',
      'dev tunnel close',
      'dev tunnel status',
      'dev tailnet setup',
      'dev tailnet add',
      'dev tailnet remove',
      'dev tailnet status',
      'dev tailnet doctor',
      'dev tailnet local',
      'dev tailnet lan',
      'dev tailnet policy',
    ]);
  });

  it('keeps ps, stop, services and tunnel as hidden top-level commands', () => {
    expect(specs.filter((s) => s.hidden === true).map((s) => s.name)).toEqual([
      'ps',
      'stop',
      'services up',
      'services down',
      'services status',
      'services logs',
      'tunnel open',
      'tunnel close',
      'tunnel status',
    ]);
  });

  it('gives a hidden old name the options and summary of its subcommand', () => {
    const byName = new Map(specs.map((s) => [s.name, s]));
    for (const [old, now] of [
      ['stop', 'dev stop'],
      ['tunnel close', 'dev tunnel close'],
    ] as const) {
      expect(byName.get(old)?.options).toEqual(byName.get(now)?.options);
      expect(byName.get(old)?.summary).toBe(byName.get(now)?.summary);
    }
  });
});
