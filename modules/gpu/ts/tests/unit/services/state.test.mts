import { describe, expect, it } from 'vitest';
import { fleetStateSchema } from '../../../src/services/state.mts';
import { stateJson } from '../../support/fleet.mts';

describe('fleetStateSchema', () => {
  it('reads the shared fixture and drops no field of it', () => {
    expect(fleetStateSchema.parse(stateJson())).toEqual(stateJson());
  });

  it('refuses a state of another version', () => {
    expect(fleetStateSchema.safeParse({ ...(stateJson() as object), version: 2 }).success).toBe(false);
  });
});
