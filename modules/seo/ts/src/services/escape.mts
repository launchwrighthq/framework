/**
 * Escapes text for XML and for an HTML attribute in double quotes. The sitemap protocol asks for
 * all five entities in a `<loc>` value. It is the kernel `escapeHtml`: `'` becomes `&#39;`, which
 * XML also reads.
 */
export { escapeHtml as escapeXml } from '@launchwrighthq/kernel';
