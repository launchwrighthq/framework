import { z } from '@launchwrighthq/kernel';

/**
 * The TS side of `gpu` reads no config keys. The Python side owns config section `gpu`
 * (`launchwright.gpu.settings`), so the TS provider declares no section and never rejects a key
 * that only Python reads.
 */
export const gpuConfig = z.strictObject({});
export type GpuConfig = z.infer<typeof gpuConfig>;
