import { z } from '@launchwrighthq/kernel';

const LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/;

/** How often the builder sweep fails the runs whose worker went silent. */
export const BUILDER_SWEEP_EVERY_MS = 60_000;

/**
 * Config `partners.landings.builder`: the limits of the landing builder.
 * - `runsPerGeneration`: the done runs of one generation.
 * - `generationsPerDay`: the generations a UTC day of a partner whose terms set none.
 * - `locales`: the languages of every page. A words run writes the first; a translate run the rest.
 * - `sweepEveryMs`: how often the sweep fails a run whose lease ended.
 */
export const landingsBuilderConfig = z.strictObject({
  runsPerGeneration: z.number().int().min(1).max(50).default(6),
  generationsPerDay: z.number().int().min(0).max(100).default(5),
  locales: z.array(z.string().regex(LOCALE, 'A locale such as en or pt-BR')).min(1).max(20).default(['en']),
  sweepEveryMs: z.number().int().min(10_000).default(BUILDER_SWEEP_EVERY_MS),
});

/** Config section `partners.landings`. */
export const landingsConfig = z.strictObject({ builder: landingsBuilderConfig.prefault({}) });
export type LandingsConfig = z.infer<typeof landingsConfig>;
export type LandingsBuilderConfig = z.infer<typeof landingsBuilderConfig>;
