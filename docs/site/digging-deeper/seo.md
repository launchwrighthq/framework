---
title: SEO
sources:
  - modules/seo/README.md
  - modules/seo/module.toml
  - modules/seo/ts/src/config.mts
  - modules/seo/ts/src/tokens.mts
  - modules/seo/ts/src/provider.mts
  - modules/seo/ts/src/routes.mts
  - modules/seo/ts/src/services/seo.mts
  - modules/seo/ts/src/services/head.mts
  - modules/seo/ts/src/services/meta.mts
  - modules/seo/ts/src/services/og.mts
  - modules/seo/ts/src/services/sitemap.mts
  - modules/seo/ts/src/services/robots.mts
  - modules/seo/ts/src/services/json-ld.mts
  - modules/seo/ts/src/services/crawler.mts
  - modules/seo/ts/src/services/page-head.mts
synced:
  commit: cabefb27f
  hash: sha256:2d2a7761dadee988676a7e629fe209f41f4fed5c067a87432323c7cb5e6038bb
---

# SEO

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
- [Head Tags](#head-tags)
  - [Canonical and Alternate Links](#canonical-and-alternate-links)
  - [Title and Description](#title-and-description)
  - [Server-Rendered Pages](#server-rendered-pages)
- [Social Images](#social-images)
- [Sitemaps](#sitemaps)
  - [Dynamic Pages](#dynamic-pages)
- [Robots](#robots)
  - [Robots per Tenant](#robots-per-tenant)
- [Structured Data](#structured-data)
- [Crawler Pages](#crawler-pages)
- [Reference](#reference)

## Introduction {#introduction}

The `seo` module writes the data that search engines and link previews read: canonical and
`hreflang` links, titles and descriptions, `og:image` tags, a sitemap for each locale, `robots.txt`
and JSON-LD. It reads the locales from the [Localization](localization.md) module and the pages from
the route table of the `http` module. This page makes the `podcasts` site discoverable in English,
Spanish and German. The module is TypeScript only.

## Adding the Module {#adding-the-module}

```bash
lw add seo
```

`lw add` also adds `http` and `i18n`. The module has no env keys. The `renderer` module is an
optional peer: it makes the images for `og:image` tags (see [Rendering](rendering.md)).

## Configuration {#configuration}

The config section is `seo`. Every key has a default. `baseUrl` is the public origin of the site:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    // ...
    i18n: { locales: ['en', 'es', 'de'] },
    seo: { baseUrl: 'https://podcasts.example', sitemap: { exclude: ['account'] } },
  },
});
```

| Key | Default | What it does |
|---|---|---|
| `baseUrl` | none | The public origin, with no path and no trailing slash. Without it, the origin of the request. |
| `sitemap.maxUrls` | `50000` | The most URLs in one sitemap file (1 to 50,000). |
| `sitemap.cache` | `public, max-age=3600` | The `Cache-Control` of the sitemaps. |
| `sitemap.exclude` | `[]` | Route ids or route paths to leave out of the sitemaps. |
| `robots.rules` | `[{ userAgent: '*' }]` | The groups: `userAgent`, `allow`, `disallow` and `crawlDelay`. |
| `robots.extra` | `[]` | More lines before the `Sitemap` line. |
| `robots.cache` | `public, max-age=3600` | The `Cache-Control` of `robots.txt`. |

A bad key fails `app.boot()` with a `BootError` that names the key, for example `seo.baseUrl`. A
missing `i18n` provider also fails the boot.

`seoProvider` binds `SEO`, `SITEMAPS` and an empty `SEO_ROUTE_TABLES`. Give the last one your route
tables, and mount `seoRoutes` beside them. The running example uses this route table:

```ts
import { buildHonoApp, routes } from '@launchwrighthq/http';
import { SEO_ROUTE_TABLES, seoRoutes } from '@launchwrighthq/seo';

const table = routes((r) => {
  r.group({ name: 'public', locales: 'prefix' }, (g) => {
    g.page('/', 'home', { id: 'home' });
    g.page('/episodes/:slug', 'episode', { id: 'episode' });
    g.page('/account', 'account', { id: 'account' });
  });
});

app.instance(SEO_ROUTE_TABLES, [table]);
const hono = buildHonoApp(app, [table, seoRoutes]);
```

## Head Tags {#head-tags}

### Canonical and Alternate Links {#canonical-and-alternate-links}

`SEO.headTags` returns the `<link>` tags of a page as data. `renderLinkTags` writes the HTML:

```ts
import { renderLinkTags, SEO } from '@launchwrighthq/seo';

const tags = app.get(SEO).headTags({
  route: 'episode',
  locale: 'es',
  url: 'https://podcasts.example/es/episodes/daily-build-42',
});
head += renderLinkTags(tags);
```

A page in a `locales: 'prefix'` group gets a `canonical` link in the locale of the page, one
`alternate` for each supported locale with the BCP 47 tag as `hreflang`, and an `x-default`
alternate in the default locale. Any other page gets only `canonical`. The path keeps its
parameters, drops the query and loses a trailing slash. A segment in the wrong case, a full tag or
a `legacy` segment in `url` becomes the canonical segment of the locale rule.

`route` is a matched route, a route id or a path pattern. An unknown route throws
`seo.route.unknown`, and a locale that the project does not support throws `seo.locale.unknown`.
`linkTags(input, locales)` is the same logic as a pure function for an edge app.

### Title and Description {#title-and-description}

The title, description and robots of a page come from the i18n namespace `seo`. The key is the route
id. The file `locales/en/seo.json` of the example:

```json
{ "episode": { "title": "Episode on {brand}", "description": "Listen to the newest episode." } }
```

```ts
import { metaTags, SEO, upsertHead } from '@launchwrighthq/seo';

const meta = await app.get(SEO).pageMeta({ route: 'episode', locale: 'en', values: { brand: 'Podcasts' } });
const html = upsertHead(pageHtml, { title: meta.title, meta: metaTags(meta, { locale: 'en' }) });
```

`pageHtml` is the HTML text of the page. A key that neither the locale nor the source locale holds gives no field. `routeRobots(route)`
returns `noindex, nofollow` for a page behind `auth` or `permission`. `upsertHead` puts the head into
a document: it replaces a tag that exists and adds the others before `</head>`. Without the `MESSAGES`
binding of `i18n`, `pageMeta` throws `seo.meta.messages`.

### Server-Rendered Pages {#server-rendered-pages}

A page that the server renders needs none of the calls above. At boot, the provider binds
`PAGE_HEAD` of the `http` module to `seoPageHead`, unless the project bound its own. The page
renderer then adds these tags to each document:

- The `canonical` link and the `hreflang` alternates of `headTags`.
- The title, the description and the robots of `pageMeta`.
- `og:title`, `og:description`, `og:url` and `og:locale`.
- The `og:image` and Twitter tags of the route, with the loader data of the page.

The `head()` of the page wins for the same key, so a page can set its own title. A project with no
`seo` namespace in its source locale gets only the robots of the route. JSON-LD comes from the
`jsonLd` field of the page `head()` ([Pages and Loaders](../basics/pages-loaders.md#head-tags)).

## Social Images {#social-images}

A route group picks an `og:image` template of the `renderer` module. The option has `template` and
`props(data)`, and optional `alt(data)` and `format`. Set it as `og` in the options of a group:

```ts
import { routes } from '@launchwrighthq/http';
import { BRAND_LOADER } from '@launchwrighthq/brand';
import { OG_TEMPLATES, RENDERER } from '@launchwrighthq/renderer';

interface Episode {
  title: string;
  host: string;
  date: string;
}

app.get(RENDERER).register(...OG_TEMPLATES);
const { brand } = await app.get(BRAND_LOADER).load('podcasts');

const table = routes((r) =>
  r.group(
    {
      name: 'public',
      locales: 'prefix',
      og: {
        template: 'og.article',
        props: (episode: Episode) => ({ brand, title: episode.title, author: { name: episode.host }, date: episode.date, site: 'podcasts.example' }),
        alt: (episode: Episode) => episode.title,
      },
    },
    (g) => g.page('/episodes/:slug', 'episode', { id: 'episode' }),
  ),
);
```

In the page renderer, pass the page data and write the tags:

```ts
import { renderMetaTags, SEO } from '@launchwrighthq/seo';

const og = await app.get(SEO).ogTags({ route: 'episode', locale: 'es', data: episode, url });
head += renderMetaTags(og);
```

The tags are `og:image` with its type, width and height, `og:image:alt`, `twitter:card`
(`summary_large_image`), `twitter:image` and `twitter:image:alt`. The image URL comes from
`renderer.url`. It holds a hash of the template, its version, the locale and the props, so it never
changes for the same input and a crawler can cache it for a year. A route without an option gives
no tag.

The option of a route comes from the first of these places:

1. `og` in the `pages()` data of the page.
2. `SEO_OG.route(id, option)` for the route id.
3. `og` in the options of the innermost group that sets one.
4. `SEO_OG.group(name, option)` for a group name, from the innermost. Use it for a group that a
   module builds.

An option with no `SEO_OG_IMAGES` binding throws `seo.og.renderer`. A path URL with no origin throws
`seo.og.origin`. An option without a template or a props function throws `seo.og.invalid`. When
the `renderer` provider runs, the boot of `seo` binds `SEO_OG_IMAGES` to `RENDERER`.

## Sitemaps {#sitemaps}

`GET /sitemap.xml` is the index, and it lists one file for each locale: `/sitemap-en.xml`,
`/sitemap-es.xml` and `/sitemap-de.xml`. A locale with more than `sitemap.maxUrls` URLs gets more
files, such as `/sitemap-en-2.xml`. An unknown file answers 404. Each response has the type
`application/xml; charset=utf-8` and the `Cache-Control` of `sitemap.cache`. The files are built on
each request, so the cache header sets how often your sources run.

A file lists the page routes of `SEO_ROUTE_TABLES` that use GET, have no path parameter, have no
`auth` or `permission`, and are not in `sitemap.exclude`. A page in a `prefix` group is in each
locale, with `xhtml:link` alternates. Add `sitemap: false` to the `pages()` data of a page to leave
it out. A page in another group is only in the file of the default locale.

The `lastmod` of a page is the `lastmod` of its `pages()` data, else the first value that a
provider gives. Register a provider with `SITEMAPS.routeLastmod(fn)`. A value is a `Date` or a W3C
date string such as `2026-11-14`. Another string throws `seo.lastmod.invalid`.

### Dynamic Pages {#dynamic-pages}

Episode pages come from the database, not from the route table. A sitemap source lists them:

```ts
import { defineSitemapSource, SITEMAPS } from '@launchwrighthq/seo';

app.get(SITEMAPS).register(
  defineSitemapSource({
    id: 'episodes',
    entries: async () => [{ path: '/episodes/daily-build-42', lastmod: '2026-11-14' }],
  }),
);
```

A source with `locales: 'prefix'` (the default) runs once for each locale, and its paths go under
the segment of the locale. Each entry gets alternates for every locale. A source with
`locales: 'none'` runs once and its paths stay as they are. The id is lower case: letters, digits,
dots and hyphens.

## Robots {#robots}

`GET /robots.txt` writes one group for each rule of `robots.rules`, then `robots.extra`, then the
line `Sitemap: <origin>/sitemap.xml`. The `Sitemap` line is always there. A rule with no `allow`
and no `disallow` gets an empty `Disallow:`, which allows all pages. The `podcasts` site keeps
crawlers out of the account page, the route `account` of the route table above:

```ts
seo: {
  baseUrl: 'https://podcasts.example',
  robots: { rules: [{ userAgent: '*', disallow: ['/account'] }] },
},
```

A value with a line break fails the boot.

### Robots per Tenant {#robots-per-tenant}

`SEO_TENANT` is a function `(ctx) => TenantSeo | undefined`, and it may be async. The `tenancy`
module or your project binds it. `TenantSeo` has two optional keys. `origin` is the public origin of
the tenant, and it wins over `seo.baseUrl` in the sitemaps and in `robots.txt`. `robots` is a policy
that replaces `seo.robots` for the tenant.

## Structured Data {#structured-data}

The module builds schema.org nodes: `organization`, `website`, `breadcrumb`, `product`,
`softwareApplication` and `article`. `jsonLdScript(nodes)` writes one node or a `@graph` of nodes as
a `<script>` element. The text is safe inside the element. `jsonLdJson(nodes)` gives the JSON alone.

```ts
import { jsonLdScript, organization } from '@launchwrighthq/seo';

head += jsonLdScript(organization({ name: 'Podcasts', url: 'https://podcasts.example/' }));
```

## Crawler Pages {#crawler-pages}

The module does not render pages. `isCrawler(userAgent)` is true for a search engine, a link preview
bot or an AI crawler. `crawlerPages(options)` is a middleware for a group, a route or
`HTTP_MIDDLEWARE`. On a GET or HEAD of a page route from a crawler, it calls
`CrawlerRenderer.render(route, ctx)`. A `Response` from the renderer is the answer. `undefined` lets
the normal page answer. The renderer is the `renderer` option or the `CRAWLER_RENDERER` binding. Each
response of a matched route gets `Vary: User-Agent`.

A page that the server renders gives a crawler the full document already: the renderer waits for
every Suspense boundary when `isCrawler` matches the user agent. Keep `crawlerPages` for the pages
with `ssr: false`.

## Reference {#reference}

- [Module seo](../reference/modules/seo.md): every config key, export and route.
- [Localization](localization.md): the locale list and the segment rule that the links use.
- [Rendering](rendering.md): the templates and the image URLs of `og:image` tags.
