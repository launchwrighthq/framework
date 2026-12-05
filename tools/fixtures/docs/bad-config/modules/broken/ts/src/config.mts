import { z } from '@launchwrighthq/kernel';

export const brokenConfig = z.object({ a: z.string() });
// zod calls this override while it converts the schema, so the conversion throws.
(brokenConfig._zod as { toJSONSchema?: () => never }).toJSONSchema = () => {
  throw new Error('fixture cannot convert');
};
