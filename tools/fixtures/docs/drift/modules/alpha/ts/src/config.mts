import { z } from '@launchwrighthq/kernel';

export const alphaConfig = z.object({
  default: z.string().default('fake'),
  retries: z.number().int().default(3),
});
