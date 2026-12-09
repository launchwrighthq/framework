# seo

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `seo` module gives canonical and hreflang links, og:image tags from the `renderer` templates, a
sitemap index with one sitemap per locale, JSON-LD helpers, robots.txt per tenant and a hook for
crawler pages. Spec sections 2.11.7 (`seo`
row) and 2.14 describe it. It is TS only.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/seo` | `import { seoProvider, seoRoutes, SEO } from '@launchwrighthq/seo'` |

The module reads the locales and the segment rule from the `LOCALE_RESOLVER` of the `i18n`
module. It reads the pages from the route table of `http`.

## What it gives

| TS | What it does |
|---|---|
| `seoProvider` | Binds `SEO`, `SITEMAPS` and an empty `SEO_ROUTE_TABLES`. Requires the `i18n` provider. Binds `SEO_OG_IMAGES` to `RENDERER` when the `renderer` provider runs. |
| `seoRoutes` | The module routes `GET /robots.txt`, `GET /sitemap.xml` and `GET /sitemap-<segment>.xml` (ids `robots`, `sitemap.index`, `sitemap.file`). |
| `SEO.headTags({ route, locale, url, routeTable })` | The `<link>` tags of a page, as data. `renderLinkTags(tags)` writes the HTML. |
| `SEO.ogTags({ route, locale, data, url, routeTable })` | The og:image and Twitter card `<meta>` tags of a page, as data. `renderMetaTags(tags)` writes the HTML. |
| `SEO_OG` (`group(name, option)`, `route(id, option)`) | The og option `{ template, props(data), alt?, format? }` of a route group by name, or of a route. |
| `linkTags(input, locales)` | The same, as a pure function with a `LocaleSet` argument, for an edge app. |
| `defineSitemapSource({ id, locales, entries(locale) })` | A source of dynamic pages. Register it with `app.get(SITEMAPS).register(source)`. |
| `SITEMAPS.routeLastmod(fn)` | A lastmod provider for static page routes. |
| `organization`, `website`, `breadcrumb`, `product`, `softwareApplication`, `article` | JSON-LD nodes (schema.org). |
| `jsonLdScript(nodes)`, `jsonLdJson(nodes)` | Writes one node or a `@graph` of nodes, safe inside a `<script>` element. |
| `isCrawler(userAgent)` | True for a search engine, a link preview bot or an AI crawler. |
| `crawlerPages(options)` | The route hook that sends a crawler to a `CrawlerRenderer`. |
| Tokens `SEO`, `SITEMAPS`, `SEO_ROUTE_TABLES`, `SEO_TENANT`, `CRAWLER_RENDERER`, `SEO_OG`, `SEO_OG_IMAGES` | Extension points. |

## Head tags

A page in a `locales: 'prefix'` group gets these links:

- `canonical`: the URL in the locale of the page, with the canonical segment of the `i18n` rule (`/pt/x`, or `/pt-br/x` when two `pt` locales are supported).
- one `alternate` per supported locale, with the BCP 47 tag as `hreflang`.
- `alternate` with `hreflang="x-default"`: the URL in the default locale.

Any other page gets only `canonical`. The path comes from `url`, so the path parameters stay. The
query is dropped. A trailing slash is removed, and the home page is `/en`, not `/en/`. A segment
in the wrong case, a full tag or a legacy segment in `url` is replaced by the canonical segment.
The origin is config `seo.baseUrl`, else the origin of `url`.

`route` is the matched route (`ctx.route`) or a route id or path pattern. A string is looked up in
`routeTable`, else in `SEO_ROUTE_TABLES`. An unknown route throws `seo.route.unknown`. A locale that
is not supported throws `seo.locale.unknown`.

## Page meta

The title, description and robots of each page route come from the i18n namespace `seo`. The
page key is the route id, else the page name.

```json
// <messagesDir>/en-US/seo.json
{ "discover": { "title": "Discover on {brand}", "description": "New articles every day." } }
```

| TS | What it does |
|---|---|
| `SEO.pageMeta({ route, locale, values? })` | Loads the namespace, then gives `{ title?, description?, robots? }`. A key that neither the locale nor the source locale holds gives no field. Without the i18n `MESSAGES` binding it throws `seo.meta.messages`. |
| `pageMeta(route, locale, messages, values?)` | The same as a pure function. |
| `routeRobots(route)` | `noindex, nofollow` for a page behind `auth` or `permission`; the `robots` field of the `pages()` data when it sets one (`index` gives none). |
| `metaTags(meta, { url?, locale? })` | The tags `description`, `robots`, `og:title`, `og:description`, `og:url` and `og:locale` (`en_US`). |
| `upsertHead(html, { title?, meta?, links?, lang? })` | Puts the head into a document. It replaces the `<title>`, each `<meta>` by `name` or `property` and each `<link>` by `rel` and `hreflang`, and removes a second copy. Other tags go before `</head>`. It sets `<html lang>`. |
| `headManifest({ routes, locales, messages, values? })` | The page meta of every page route without a path parameter, by path and locale: the `head.pages` input of the `edge` app. |

## og:image

A route group picks an og:image template of the `renderer` module (spec 2.32). The option is
`{ template, props(data), alt?(data), format? }`, and it goes in `og` of the `http` group options:

```ts
import { routes } from '@launchwrighthq/http';
import { OG_TEMPLATES, RENDERER } from '@launchwrighthq/renderer';
import { renderMetaTags, SEO } from '@launchwrighthq/seo';

app.get(RENDERER).register(...OG_TEMPLATES);
const table = routes((r) =>
  r.group(
    {
      name: 'blog',
      locales: 'prefix',
      og: {
        template: 'og.article',
        props: (post: Post) => ({ brand, title: post.title, author: { name: post.author }, date: post.date, site: 'example.com' }),
        alt: (post: Post) => post.title,
      },
    },
    (g) => g.page('/blog/:slug', 'post', { id: 'post' }),
  ),
);

// In the page renderer, with the page data:
const og = await app.get(SEO).ogTags({ route: ctx.route, locale, data: post, url: ctx.url });
head += renderMetaTags(og);
```

The option of a route comes from the first of these:

1. `og` in the `pages()` data of the page: `g.pages([{ path: '/about', page: 'about', og: { template, props } }])`.
2. `SEO_OG.route(id, option)` for the route id.
3. `og` in the options of the innermost group that sets one.
4. `SEO_OG.group(name, option)` for its groups, from the innermost. `name` is a group name or the
   dotted path of nested names, for example `blog.series`. Use it for a group that a module builds,
   for example `app.get(SEO_OG).group('blog', { template, props })`.

A route without an option gives no tag. The tags are `og:image`, `og:image:type`,
`og:image:width`, `og:image:height`, `og:image:alt` (with `alt`), `twitter:card`
(`summary_large_image`), `twitter:image` and `twitter:image:alt`. The image URL is
`renderer.url(template, props(data), { locale })`: a hash of the template, its version, the locale
and the props, so it is immutable and a crawler can cache it for a year. A path URL (the renderer
has no `baseUrl`) gets config `seo.baseUrl`, else the origin of `url`.

The source of the URLs is `SEO_OG_IMAGES`. When the `renderer` provider runs, the seo boot binds it
to `RENDERER`. A binding that a provider made before the seo boot stays, and a project can bind
it again after boot. `renderer` is an optional peer: seo loads it by a variable specifier at boot,
so a project without `renderer` bundles none of its code.

Errors: `seo.og.renderer` (an option and no `SEO_OG_IMAGES`), `seo.og.origin` (a path URL and no
origin), `seo.og.invalid` (an option without a template or a props function), and the renderer
errors, for example `renderer.props.invalid`.

## Sitemaps

`GET /sitemap.xml` is the index. It lists one file per locale: `/sitemap-<segment>.xml`. A locale
with more than `seo.sitemap.maxUrls` URLs gets more files: `/sitemap-en-2.xml`, `/sitemap-en-3.xml`.
A whole segment wins over a page number, so `sitemap-es-419.xml` is the `es-419` locale. An
unknown file gives 404. Each response has `Content-Type: application/xml; charset=utf-8` and the
`Cache-Control` of `seo.sitemap.cache`. The files are built on each request, so the cache header
sets how often the sources run.

A file of a locale lists these URLs:

1. Each page route of `SEO_ROUTE_TABLES` that is GET, has no path parameter, has no `auth` and no
   `permission`, does not set `sitemap: false` in its `pages()` data, and is not in
   `seo.sitemap.exclude`. A page in a `locales: 'prefix'` group is in each locale, under the
   segment, with `xhtml:link` alternates for each locale and `x-default`. Any other page is in the
   file of the default locale only, without alternates.
2. The entries of each source. A `prefix` source (the default) is called once per locale. Its paths
   go under the segment. An entry has alternates for each locale, or for the locales in
   `alternates`, or none for `alternates: false`. A `none` source is called once, for the default
   locale, and its paths stay as they are.

`lastmod` of a static page is `lastmod` in its `pages()` data, else the first lastmod provider that
gives a value. A value is a `Date` or a W3C date string (`2026-11-11`, `2026-11-11T10:00:00Z`).
Another string throws `seo.lastmod.invalid`. The `lastmod` of an index entry is the latest
`lastmod` in its file. Paths are percent-encoded once. A URL that is already in the file is not
added again.

## Robots

`GET /robots.txt` writes one group per rule of `seo.robots.rules`, then `seo.robots.extra`, then
`Sitemap: <origin>/sitemap.xml`. The `Sitemap` line is always there. A rule with no `allow` and no
`disallow` gets an empty `Disallow:`, which allows all. A value with a line break fails boot, or
gives 500 when it comes from the tenant hook.

## Tenants

`SEO_TENANT` is a function `(ctx) => TenantSeo | undefined` (it can be async). The `tenancy` module
or the project binds it. `TenantSeo` has two optional keys:

- `origin`: the public origin of the tenant. It wins over `seo.baseUrl` in the sitemaps and in
  robots.txt.
- `robots`: a robots policy that replaces `seo.robots` for the tenant.

## Crawler pages

The module does not render pages. `crawlerPages()` is a middleware for a group, a route or
`HTTP_MIDDLEWARE`. On a GET or HEAD of a page route (or of the routes that `match` selects) from a
crawler, it calls `CrawlerRenderer.render(route, ctx)`. A `Response` from the renderer is the
answer. `undefined` lets the normal page answer. The renderer is the `renderer` option, else the
`CRAWLER_RENDERER` binding. Each response of a matched route gets `Vary: User-Agent`.

## Config keys

Section `seo`. Every key has a default.

| Key | Default | Meaning |
|---|---|---|
| `baseUrl` | none | The public origin, for example `https://example.com`, without a path or a trailing slash. Without it, the origin of the request is used. |
| `sitemap.maxUrls` | `50000` | The most URLs in one sitemap file, 1 to 50,000. |
| `sitemap.cache` | `public, max-age=3600` | The `Cache-Control` of the sitemaps. |
| `sitemap.exclude` | `[]` | Route ids or route paths to leave out. |
| `robots.rules` | `[{ userAgent: '*' }]` | The groups: `userAgent` (a string or a list), `allow`, `disallow`, `crawlDelay`. |
| `robots.extra` | `[]` | More lines before the `Sitemap` line. |
| `robots.cache` | `public, max-age=3600` | The `Cache-Control` of robots.txt. |

A bad key fails `app.boot()` with `BootError` that names the key, for example `seo.baseUrl` or
`seo.robots.rules.0.disallow.0`. A missing `i18n` provider also fails boot.

## Example

```ts
import { buildHonoApp, routes } from '@launchwrighthq/http';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { createApp } from '@launchwrighthq/kernel';
import { defineSitemapSource, jsonLdScript, organization, SEO, SEO_ROUTE_TABLES, seoProvider, seoRoutes, SITEMAPS } from '@launchwrighthq/seo';

const table = routes((r) => {
  r.group({ name: 'public', locales: 'prefix', ssr: true }, (g) => {
    g.page('/', 'home', { id: 'home' });
    g.page('/articles/:slug', 'article', { id: 'article' });
  });
});

const app = createApp({
  providers: [i18nProvider, seoProvider],
  config: { i18n: { locales: ['en-US', 'pt-BR'] }, seo: { baseUrl: 'https://example.com' } },
});
await app.boot();
app.instance(SEO_ROUTE_TABLES, [table]);
app.get(SITEMAPS).register(
  defineSitemapSource({ id: 'article', entries: async () => [{ path: '/articles/abc', lastmod: '2026-11-01' }] }),
);
const hono = buildHonoApp(app, [table, seoRoutes]);

// In the page renderer:
const tags = app.get(SEO).headTags({ route: 'article', locale: 'pt-BR', url: 'https://example.com/pt/articles/abc' });
// canonical https://example.com/pt/articles/abc, en-US, pt-BR, x-default https://example.com/en/articles/abc
const script = jsonLdScript(organization({ name: 'Example', url: 'https://example.com/' }));
```

## Tests

```bash
pnpm --filter @launchwrighthq/seo test
pnpm --filter @launchwrighthq/seo typecheck
```

## Links

- Reference: [seo](../../docs/site/reference/modules/seo.md).
- Guide: [SEO](../../docs/site/digging-deeper/seo.md).
