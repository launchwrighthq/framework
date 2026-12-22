import type { FleetPlanner } from '@launchwrighthq/dev';
import { describe, expect, it } from 'vitest';
import { fleetPlanner, type PlanTables } from '../../../src/services/dev-fleet.mts';

describe('fleetPlanner', () => {
  it('fits the planner contract of module dev', () => {
    const planner: FleetPlanner<PlanTables> = fleetPlanner;
    expect(planner.section).toBe('gpu');
  });
});
