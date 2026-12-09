// The local interface of the optional peer `db` of observe. The typecheck assigns the real db
// module to it, so a db change that breaks observe fails the gate.
import type { Db, DbVitalsSink, VitalsPoolGauge, VitalsRole, VitalsSqlFamily } from '@launchwrighthq/db';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { DbPeer } from '../../../src/services/peers.mts';
import type { ConnectionRole, PoolGauge, SqlFamily, VitalsSink } from '../../../src/services/vitals.mts';

describe('the optional peer interface of observe', () => {
  it('matches the real db module with DbPeer', async () => {
    const db: DbPeer<Db> = await import('@launchwrighthq/db');
    expectTypeOf<VitalsSink>().toExtend<DbVitalsSink>();
    expectTypeOf<ConnectionRole>().toEqualTypeOf<VitalsRole>();
    expectTypeOf<SqlFamily>().toEqualTypeOf<VitalsSqlFamily>();
    expectTypeOf<PoolGauge>().toEqualTypeOf<VitalsPoolGauge>();
    expect([typeof db.DB.name, typeof db.watchDbVitals]).toEqual(['string', 'function']);
  });
});
