/**
 * A crawler or a link unfurler that names itself in its user agent. WhatsApp sends
 * `WhatsApp/<version>` with no `bot` word, so it is named.
 */
export const CRAWLER_UA = /bot|crawler|spider|preview|facebookexternalhit|whatsapp|claude-user|perplexity-user|chatgpt-user|inspectiontool/i;

/** True when the user agent matches `pattern`. An absent user agent is not a crawler. */
export function isCrawler(userAgent: string | null | undefined, pattern: RegExp = CRAWLER_UA): boolean {
  return pattern.test(userAgent ?? '');
}
