// The optional peer `gpu` of ops. Its schema loads through `optionalPeer` with a variable
// specifier, and the types list only the columns that the gpu cost source reads, so a project
// without `gpu` type-checks the ops sources. `tests/unit/services/peers.test.mts` assigns the real
// schema.
import { optionalPeer } from '@launchwrighthq/kernel';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';

const GPU_SCHEMA_PEER = '@launchwrighthq/gpu/schema';

/** The columns of a `gpu_hosts` row that the gpu cost source reads. `priceMinor` is per hour. */
export type GpuHostRow = {
  provider: string;
  shape: string;
  currency: string;
  priceMinor: number;
  createdAt: Date;
  releasedAt: Date | null;
};

/** The members of `@launchwrighthq/gpu/schema` that ops reads. A row of `gpuHosts` holds a `GpuHostRow`. */
export interface GpuSchemaPeer {
  readonly gpuHosts: PgTable & { readonly createdAt: AnyPgColumn; readonly releasedAt: AnyPgColumn };
}

/** `@launchwrighthq/gpu/schema`, or undefined when `gpu` is not installed. */
export function gpuSchemaPeer(): Promise<GpuSchemaPeer | undefined> {
  return optionalPeer<GpuSchemaPeer>(GPU_SCHEMA_PEER, () => import(/* @vite-ignore */ GPU_SCHEMA_PEER));
}
