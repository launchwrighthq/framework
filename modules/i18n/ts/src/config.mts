import { z } from '@launchwrighthq/kernel/zod-mode';

/** A registry row that a project adds or replaces. */
export const localeInfoSchema = z.strictObject({
  tag: z.string().min(2),
  name: z.string().min(1),
  endonym: z.string().min(1),
  dir: z.enum(['ltr', 'rtl']),
});

/**
 * Config section `i18n`. `locales` is required: the supported BCP 47 tags, in picker order.
 * `defaultLocale` is the first locale when not set. `sourceLocale` is the language that the
 * catalogs are written in and that every key falls back to; it is `defaultLocale` when not set.
 */
export const i18nConfig = z.strictObject({
  locales: z.array(z.string().min(2)).min(1),
  defaultLocale: z.string().min(2).optional(),
  sourceLocale: z.string().min(2).optional(),
  legacy: z.record(z.string(), z.string()).default({}),
  cookie: z.string().min(1).default('lw_locale'),
  messagesDir: z.string().min(1).default('locales'),
  extraLocales: z.array(localeInfoSchema).default([]),
  /** The keys of one LLM call of `lw i18n translate`. */
  translateBatch: z.number().int().min(1).default(40),
});
export type I18nConfig = z.infer<typeof i18nConfig>;
