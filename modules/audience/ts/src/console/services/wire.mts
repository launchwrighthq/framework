// The answers of the audience console endpoints, as the page reads them. Type imports only, so no
// server code reaches the browser bundle.
import type { z } from '@launchwrighthq/kernel';
import type { acquisitionSchema, devicesSchema, geoSchema, languagesSchema, reachSchema } from '../../http/audience.mts';
import type { seoPagesSchema, seoQueriesSchema } from '../../http/seo.mts';
import type { AudienceOptions } from '../../services/ranges.mts';

/** The answer of `GET /v1/console/audience/options`. */
export type AudienceOptionsView = AudienceOptions;

export type GeoView = z.infer<typeof geoSchema>;
export type AcquisitionView = z.infer<typeof acquisitionSchema>;
export type DevicesView = z.infer<typeof devicesSchema>;
export type ReachView = z.infer<typeof reachSchema>;
export type LanguagesView = z.infer<typeof languagesSchema>;
export type FigureRowView = GeoView['rows'][number];
export type SeoQueriesView = z.infer<typeof seoQueriesSchema>;
export type SeoPagesView = z.infer<typeof seoPagesSchema>;
