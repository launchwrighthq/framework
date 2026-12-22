// The reads of `gpu.fleet_state`: one row per environment, which its control process writes.
import { type Db, withTx } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { asc, eq } from 'drizzle-orm';
import { gpuFleetState } from '../schema.mts';
import { type FleetState, fleetStateSchema } from './state.mts';

/** Reads the written states. A row that does not hold a state of this version throws `gpu.state.invalid`. */
export class FleetStates {
  constructor(private readonly db: Db) {}

  /** The environments that have a state, by name, with the time of the last pass. */
  async environments(opts: { tx?: Db } = {}): Promise<Array<{ environment: string; at: Date }>> {
    if (opts.tx) return withTx<FleetStates>(this, opts.tx).environments();
    return this.db.select({ environment: gpuFleetState.environment, at: gpuFleetState.at }).from(gpuFleetState).orderBy(asc(gpuFleetState.environment));
  }

  /** The state of one environment, or undefined when no control process wrote one. */
  async read(environment: string, opts: { tx?: Db } = {}): Promise<FleetState | undefined> {
    if (opts.tx) return withTx<FleetStates>(this, opts.tx).read(environment);
    const rows = await this.db.select().from(gpuFleetState).where(eq(gpuFleetState.environment, environment));
    return rows[0] === undefined ? undefined : this.parsed(rows[0]);
  }

  /** The state of every environment that has one. */
  async all(opts: { tx?: Db } = {}): Promise<FleetState[]> {
    if (opts.tx) return withTx<FleetStates>(this, opts.tx).all();
    const rows = await this.db.select().from(gpuFleetState).orderBy(asc(gpuFleetState.environment));
    return rows.map((row) => this.parsed(row));
  }

  private parsed(row: { environment: string; state: unknown }): FleetState {
    const found = fleetStateSchema.safeParse(row.state);
    if (found.success) return found.data;
    throw new LaunchwrightError('gpu.state.invalid', `The fleet state of "${row.environment}" has another shape than this version of the gpu module reads.`, {
      cause: found.error,
      context: { environment: row.environment },
    });
  }
}
