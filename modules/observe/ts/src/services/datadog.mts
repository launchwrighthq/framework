import { z } from '@launchwrighthq/kernel';

/**
 * The Datadog sites. A driver builds its intake host from the site, so the site is an allowlist.
 * A free text site could send the API key to another host.
 */
export const DATADOG_SITES = ['datadoghq.com', 'us3.datadoghq.com', 'us5.datadoghq.com', 'datadoghq.eu', 'ap1.datadoghq.com', 'ap2.datadoghq.com', 'ddog-gov.com'] as const;
export type DatadogSite = (typeof DATADOG_SITES)[number];

/** The `site` key of every Datadog driver. Default `datadoghq.com`. */
export const datadogSite = z.enum(DATADOG_SITES).default('datadoghq.com');
