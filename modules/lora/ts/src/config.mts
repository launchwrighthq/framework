import { z } from '@launchwrighthq/kernel';

/**
 * Config section `lora`. TS reads `maxLimit` only. The Python side reads the other keys
 * (`table`, `trainer`, `storage`, `bases`) of the same section.
 * - `maxLimit`: the largest page that `list` gives.
 */
export const loraConfig = z.object({
  maxLimit: z.number().int().min(1).default(200),
});
export type LoraConfig = z.infer<typeof loraConfig>;
