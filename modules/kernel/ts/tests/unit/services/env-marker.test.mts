import { describe, expect, it } from 'vitest';
import { envMarker, holdsEnvMarker } from '../../../src/index.mts';

describe('holdsEnvMarker', () => {
  it('finds a marker alone, inside other text and in lower case', () => {
    expect([envMarker(3), `amqp://${envMarker(12)}@q`, envMarker(0).toLowerCase()].map(holdsEnvMarker)).toEqual([true, true, true]);
  });

  it('finds no marker in a plain value', () => {
    expect(['', 'lw-env-3', 'anthropic|deepseek'].map(holdsEnvMarker)).toEqual([false, false, false]);
  });
});
