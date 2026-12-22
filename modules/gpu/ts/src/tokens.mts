import { token } from '@launchwrighthq/kernel';
import type { FleetStates } from './services/fleet-states.mts';

/** The reads of the fleet state that the control process writes. */
export const FLEET_STATES = token<FleetStates>('gpu.fleet-states');
