import { z } from '@launchwrighthq/kernel';

/**
 * Config section `lora`. TS reads `maxLimit` only. The Python side reads the other keys
 * (`table`, `trainer`, `storage`, `bases`) of the same section.
 * - `maxLimit`: the largest page that `list` gives.
 */
export const loraConfig = z.strictObject({
  maxLimit: z.number().int().min(1).default(200),
  /** Python only: the physical catalog table of the Python trainer. */
  table: z.string().min(1).optional(),
  /** Python only: the trainer drivers. The Python settings check the keys. */
  trainer: z.unknown().optional(),
  /** Python only: where the Python trainer stores a trained LoRA. The Python settings check the keys. */
  storage: z.unknown().optional(),
  /** Python only: the base-model table of the Python trainer. The Python settings check the keys. */
  bases: z.unknown().optional(),
});
export type LoraConfig = z.infer<typeof loraConfig>;
