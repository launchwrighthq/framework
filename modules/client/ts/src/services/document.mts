// The HTML document of a page: escaping, head tags, the page payload that carries the loader
// data from the server to the client, and its reader on the client.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { escapeHtml } from '@launchwrighthq/kernel/html';
import type { ServerFacts } from '@launchwrighthq/ui';
import type { ClientSettings } from '../config.mts';
import type { CatalogPayload } from './i18n.mts';
import type { HeadTags } from './page.mts';

/** The id of the JSON script that holds the page payload. */
export const PAYLOAD_ID = '__lw_page';
/** The id of the element that holds the page markup. */
export const ROOT_ID = 'app';

/** One page route of the route table, for the client router. */
export interface ClientRoute {
  /** The path pattern without the locale segment, for example `/articles/:id`. */
  path: string;
  page: string;
  locales: 'prefix' | 'none';
  ssr?: boolean;
}

/** What the server put into the page slot of the document. */
export type PageContent = 'page' | 'fallback' | 'not-found' | 'error';

/** What the server gives the client entry of a page. */
export interface PagePayload {
  page: string;
  /** False when the server did not render the page: the client runs `load` and renders. */
  ssr: boolean;
  data: unknown;
  locale: string;
  params: Record<string, string>;
  query: Record<string, string>;
  path: string;
  i18n?: CatalogPayload;
  settings?: ClientSettings;
  /** The facts that the server render read. The first client render reads the same. */
  facts: ServerFacts;
  routes: readonly ClientRoute[];
  /** The path segment of each locale, for example `pt-br` for `pt-BR`. */
  segments: Readonly<Record<string, string>>;
  /** `/`, or the mount of a Mini App, such as `/tg/`. */
  base: string;
  mini?: boolean;
  content: PageContent;
  /** The status of a `not-found` or an `error` document. */
  status?: number;
}

export { escapeHtml };

const JSON_ESCAPES: Record<string, string> = { '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029' };

/**
 * JSON for a `<script>` element. `<`, `>` and `&` become `\u` escapes, so a value that holds
 * `</script>` cannot end the element. Undefined becomes `null`.
 */
export function serializeJson(value: unknown): string {
  return (JSON.stringify(value) ?? 'null').replace(/[<>&\u2028\u2029]/g, (c) => JSON_ESCAPES[c] ?? c);
}

const ATTR_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:.-]*$/;

function attrs(map: Readonly<Record<string, string>>): string {
  return Object.entries(map)
    .map(([name, value]) => {
      if (!ATTR_NAME.test(name)) throw new LaunchwrightError('client.head.attribute', `"${name}" is not a valid attribute name`, { context: { name } });
      return ` ${name}="${escapeHtml(value)}"`;
    })
    .join('');
}

type TagAttrs = Readonly<Record<string, string>>;

/** The key of a meta tag: its `name`, else its `property`. Tags with no key never replace each other. */
function metaKey(tag: TagAttrs): string | undefined {
  if (tag.name !== undefined) return `name:${tag.name}`;
  return tag.property === undefined ? undefined : `property:${tag.property}`;
}

/** The key of a link tag: `rel` and `hreflang`. */
function linkKey(tag: TagAttrs): string | undefined {
  return tag.rel === undefined ? undefined : `${tag.rel}|${tag.hreflang ?? ''}`;
}

/** The tags of `lower` and `upper`, where an `upper` tag replaces each `lower` tag of the same key. */
function mergeTags(lower: readonly TagAttrs[] | undefined, upper: readonly TagAttrs[] | undefined, key: (tag: TagAttrs) => string | undefined): TagAttrs[] {
  const taken = new Set((upper ?? []).map(key).filter((k) => k !== undefined));
  return [...(lower ?? []).filter((tag) => !taken.has(key(tag) ?? '')), ...(upper ?? [])];
}

/** The meta tags that the fields title, description, image, canonical and noindex stand for. */
function derivedMeta(tags: HeadTags): TagAttrs[] {
  const out: TagAttrs[] = [];
  if (tags.title !== undefined) out.push({ property: 'og:title', content: tags.title });
  if (tags.description !== undefined) out.push({ name: 'description', content: tags.description }, { property: 'og:description', content: tags.description });
  if (tags.image !== undefined) {
    out.push({ property: 'og:image', content: tags.image });
    if (tags.imageAlt !== undefined) out.push({ property: 'og:image:alt', content: tags.imageAlt });
    out.push({ name: 'twitter:card', content: 'summary_large_image' });
  }
  if (tags.canonical !== undefined) out.push({ property: 'og:url', content: tags.canonical });
  if (tags.noindex === true) out.push({ name: 'robots', content: 'noindex' });
  return out;
}

/** Every meta tag of `tags`: an explicit `meta` entry wins over a derived tag of the same key. */
function allMeta(tags: HeadTags): TagAttrs[] {
  return mergeTags(derivedMeta(tags), tags.meta, metaKey);
}

/** Every link tag of `tags`: an explicit `links` entry wins over the canonical link. */
function allLinks(tags: HeadTags): TagAttrs[] {
  return mergeTags(tags.canonical === undefined ? [] : [{ rel: 'canonical', href: tags.canonical }], tags.links, linkKey);
}

/**
 * The `<head>` tags of a page: the title, then each meta tag, each link tag and one JSON-LD
 * script per `jsonLd` object with the CSP nonce. Description, Open Graph, Twitter card,
 * canonical and robots tags come from their fields unless `meta` or `links` holds the same key.
 */
export function headHtml(tags: HeadTags, nonce?: string): string {
  const out: string[] = [];
  if (tags.title !== undefined) out.push(`<title>${escapeHtml(tags.title)}</title>`);
  for (const m of allMeta(tags)) out.push(`<meta${attrs(m)}>`);
  for (const l of allLinks(tags)) out.push(`<link${attrs(l)}>`);
  for (const data of tags.jsonLd ?? []) out.push(`<script type="application/ld+json"${nonceAttr(nonce)}>${serializeJson(data)}</script>`);
  return out.join('');
}

/**
 * The head tags of `lower` with the tags of `upper` on top. A tag of `upper` replaces the tag of
 * `lower` with the same key: the title, a meta tag of the same name or property, and a link of
 * the same rel and hreflang. A field such as `description` counts as the meta tags it stands
 * for. JSON-LD objects of both join.
 */
export function mergeHead(lower: HeadTags, upper: HeadTags): HeadTags {
  const title = upper.title ?? lower.title;
  const meta = mergeTags(allMeta(lower), allMeta(upper), metaKey);
  const links = mergeTags(allLinks(lower), allLinks(upper), linkKey);
  const jsonLd = [...(lower.jsonLd ?? []), ...(upper.jsonLd ?? [])];
  return { ...(title === undefined ? {} : { title }), meta, links, ...(jsonLd.length > 0 ? { jsonLd } : {}) };
}

/**
 * An inline `<script>` element. Throws `client.script.unsafe` when the code holds `</script`,
 * which would end the element early.
 */
export function inlineScript(code: string, nonce?: string, id?: string): string {
  if (/<\/script/i.test(code)) throw new LaunchwrightError('client.script.unsafe', 'An inline script must not hold "</script"');
  return `<script${id === undefined ? '' : ` id="${escapeHtml(id)}"`}${nonceAttr(nonce)}>${code}</script>`;
}

/** The ` nonce="..."` attribute of a script element, or nothing without a nonce. */
export function nonceAttr(nonce: string | undefined): string {
  return nonce === undefined ? '' : ` nonce="${escapeHtml(nonce)}"`;
}

/** The page payload of the document. Throws `client.payload.missing` or `client.payload.invalid`. */
export function readPayload(doc: Document = document): PagePayload {
  const el = doc.getElementById(PAYLOAD_ID);
  if (el === null) {
    throw new LaunchwrightError('client.payload.missing', `The document has no #${PAYLOAD_ID} script. Is the page served by the page renderer?`);
  }
  try {
    return JSON.parse(el.textContent ?? '') as PagePayload;
  } catch (cause) {
    throw new LaunchwrightError('client.payload.invalid', `#${PAYLOAD_ID} does not hold valid JSON`, { cause });
  }
}
