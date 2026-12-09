import { z } from '@launchwrighthq/kernel/zod-mode';

/** Config section `ui`: the name of the active theme, for example `default`. */
export const uiConfig = z.strictObject({
  theme: z.string().min(1),
});
export type UiConfig = z.infer<typeof uiConfig>;
