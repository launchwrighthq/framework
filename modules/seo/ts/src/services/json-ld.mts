// JSON-LD helpers (schema.org). Each helper gives one node with `@context` and `@type`. Keys
// whose value is undefined are left out. `jsonLdScript` writes one or more nodes as a script tag.

/** A JSON-LD node. */
export type JsonLd = { '@context'?: string; '@type': string; '@id'?: string } & Record<string, unknown>;

const CONTEXT = 'https://schema.org';

/** The fields without the keys whose value is undefined. */
function compact(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

function node(type: string, fields: Record<string, unknown>): JsonLd {
  return { '@context': CONTEXT, '@type': type, ...compact(fields) };
}

/** A reference to a node by `@id`, or a person or organization by name. */
export type Party = string | { name: string; url?: string; '@id'?: string; type?: 'Person' | 'Organization' };

function party(p: Party | undefined, fallback: 'Person' | 'Organization'): Record<string, unknown> | undefined {
  if (p === undefined) return undefined;
  if (typeof p === 'string') return { '@type': fallback, name: p };
  const { type, ...rest } = p;
  return { '@type': type ?? fallback, ...rest };
}

export interface OrganizationInput {
  name: string;
  url: string;
  id?: string;
  logo?: string;
  /** Profiles on other sites. */
  sameAs?: string[];
  email?: string;
}

export function organization(o: OrganizationInput): JsonLd {
  return node('Organization', { '@id': o.id, name: o.name, url: o.url, logo: o.logo, sameAs: o.sameAs, email: o.email });
}

export interface WebsiteInput {
  name: string;
  url: string;
  id?: string;
  description?: string;
  inLanguage?: string;
  /** The `@id` of the publisher, for example the organization node. */
  publisherId?: string;
  /** A search URL with `{search_term_string}`, for the sitelinks search box. */
  searchUrl?: string;
}

export function website(w: WebsiteInput): JsonLd {
  return node('WebSite', {
    '@id': w.id,
    name: w.name,
    url: w.url,
    description: w.description,
    inLanguage: w.inLanguage,
    publisher: w.publisherId === undefined ? undefined : { '@id': w.publisherId },
    potentialAction:
      w.searchUrl === undefined
        ? undefined
        : { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: w.searchUrl }, 'query-input': 'required name=search_term_string' },
  });
}

/** A breadcrumb trail, outermost first. The last item can leave out `url`. */
export function breadcrumb(items: ReadonlyArray<{ name: string; url?: string }>): JsonLd {
  return node('BreadcrumbList', {
    itemListElement: items.map((item, i) => ({ '@type': 'ListItem', position: i + 1, name: item.name, ...(item.url !== undefined ? { item: item.url } : {}) })),
  });
}

/** A price offer. `price` is a decimal string or a number; `priceCurrency` is ISO 4217. */
export interface OfferInput {
  price: string | number;
  priceCurrency: string;
  url?: string;
  name?: string;
  availability?: 'InStock' | 'OutOfStock' | 'PreOrder' | 'Discontinued' | 'OnlineOnly';
  priceValidUntil?: string;
}

/** `Array.isArray` with a readonly array type guard. */
function isList<T>(v: T | readonly T[]): v is readonly T[] {
  return Array.isArray(v);
}

function offers(list: OfferInput | readonly OfferInput[] | undefined): unknown {
  if (list === undefined) return undefined;
  const one = (o: OfferInput): Record<string, unknown> =>
    compact({
      '@type': 'Offer',
      name: o.name,
      price: String(o.price),
      priceCurrency: o.priceCurrency,
      url: o.url,
      availability: o.availability === undefined ? undefined : `${CONTEXT}/${o.availability}`,
      priceValidUntil: o.priceValidUntil,
    });
  return isList(list) ? list.map(one) : one(list);
}

export interface RatingInput {
  ratingValue: number;
  ratingCount: number;
  bestRating?: number;
}

function rating(r: RatingInput | undefined): unknown {
  return r === undefined ? undefined : { '@type': 'AggregateRating', ...r };
}

export interface ProductInput {
  name: string;
  description?: string;
  image?: string | string[];
  sku?: string;
  brand?: string;
  url?: string;
  offers?: OfferInput | OfferInput[];
  aggregateRating?: RatingInput;
}

export function product(p: ProductInput): JsonLd {
  return node('Product', {
    name: p.name,
    description: p.description,
    image: p.image,
    sku: p.sku,
    brand: p.brand === undefined ? undefined : { '@type': 'Brand', name: p.brand },
    url: p.url,
    offers: offers(p.offers),
    aggregateRating: rating(p.aggregateRating),
  });
}

export interface SoftwareApplicationInput {
  name: string;
  /** For example `BusinessApplication` or `MultimediaApplication`. */
  applicationCategory: string;
  operatingSystem?: string;
  url?: string;
  description?: string;
  image?: string;
  offers?: OfferInput | OfferInput[];
  aggregateRating?: RatingInput;
}

export function softwareApplication(s: SoftwareApplicationInput): JsonLd {
  return node('SoftwareApplication', {
    name: s.name,
    applicationCategory: s.applicationCategory,
    operatingSystem: s.operatingSystem,
    url: s.url,
    description: s.description,
    image: s.image,
    offers: offers(s.offers),
    aggregateRating: rating(s.aggregateRating),
  });
}

export interface ArticleInput {
  headline: string;
  /** ISO 8601. */
  datePublished: string;
  dateModified?: string;
  url?: string;
  description?: string;
  image?: string | string[];
  inLanguage?: string;
  author?: Party | Party[];
  publisher?: Party;
  /** `Article` (the default), `NewsArticle` or `BlogPosting`. */
  type?: 'Article' | 'NewsArticle' | 'BlogPosting';
}

export function article(a: ArticleInput): JsonLd {
  const authors = a.author === undefined ? undefined : isList(a.author) ? a.author.map((p) => party(p, 'Person')) : party(a.author, 'Person');
  return node(a.type ?? 'Article', {
    headline: a.headline,
    datePublished: a.datePublished,
    dateModified: a.dateModified,
    url: a.url,
    mainEntityOfPage: a.url,
    description: a.description,
    image: a.image,
    inLanguage: a.inLanguage,
    author: authors,
    publisher: party(a.publisher, 'Organization'),
  });
}

/**
 * The JSON of one or more nodes, safe inside a `<script>` element. Several nodes go into one
 * `@graph`. `<`, `>`, `&`, U+2028 and U+2029 become `\u` escapes, so `</script>` and `<!--` in a
 * value cannot end or change the script element.
 */
export function jsonLdJson(data: JsonLd | readonly JsonLd[]): string {
  const value = isList(data)
    ? {
        '@context': CONTEXT,
        '@graph': data.map((n) => Object.fromEntries(Object.entries(n).filter(([key]) => key !== '@context'))),
      }
    : data;
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** A `<script type="application/ld+json">` element with the nodes. */
export function jsonLdScript(data: JsonLd | readonly JsonLd[]): string {
  return `<script type="application/ld+json">${jsonLdJson(data)}</script>`;
}
