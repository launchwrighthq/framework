// The local types of the optional peer `gpu` of ops. The typecheck assigns the real gpu schema to
// them, so a schema change that breaks the gpu cost source fails the gate.
import type { gpuHosts } from '@launchwrighthq/gpu/schema';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { GpuHostRow, GpuSchemaPeer } from '../../../src/services/peers.mts';

describe('the optional peer types of ops', () => {
  it('matches the real gpu schema with GpuSchemaPeer and GpuHostRow', async () => {
    const schema: GpuSchemaPeer = await import('@launchwrighthq/gpu/schema');
    expectTypeOf<typeof gpuHosts.$inferSelect>().toExtend<GpuHostRow>();
    expect([schema.gpuHosts.createdAt.name, schema.gpuHosts.releasedAt.name]).toEqual(['created_at', 'released_at']);
  });
});
