---
title: Localization
sources:
  - modules/i18n/README.md
  - modules/i18n/module.toml
  - modules/i18n/ts/src/config.mts
  - modules/i18n/ts/src/tokens.mts
  - modules/i18n/ts/src/provider.mts
  - modules/i18n/ts/src/commands/i18n.command.mts
  - modules/i18n/ts/src/jobs/translate.job.mts
  - modules/i18n/ts/src/services/messages.mts
  - modules/i18n/ts/src/services/resolver.mts
  - modules/i18n/ts/src/services/segments.mts
  - modules/i18n/ts/src/services/hashes.mts
  - modules/i18n/ts/src/services/translate.mts
  - modules/i18n/ts/src/services/llm.mts
  - modules/i18n/py/src/launchwright/i18n/__init__.py
  - modules/i18n/py/src/launchwright/i18n/provider.py
  - modules/i18n/py/src/launchwright/i18n/services/messages.py
  - modules/i18n/py/src/launchwright/i18n/services/resolver.py
synced:
  commit: 3918d7d8d
  hash: sha256:e5037538714b3f78e264d1c780f8f88475cc65e248cbf214110651d22ba41b69
---

# Localization

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
- [Message Catalogs](#message-catalogs)
  - [ICU Messages](#icu-messages)
  - [Loading and Reading Messages](#loading-and-reading-messages)
- [Choosing the Locale of a Request](#choosing-the-locale-of-a-request)
  - [Locale Segments](#locale-segments)
  - [The Edge Segment Module](#the-edge-segment-module)
- [Keeping Translations Current](#keeping-translations-current)
  - [Drift Hashes](#drift-hashes)
  - [Translating with an LLM](#translating-with-an-llm)
- [Localization in Python](#localization-in-python)
- [Reference](#reference)

## Introduction {#introduction}

The `i18n` module gives your project ICU messages in namespaces that load on demand, a locale
registry, one rule for the locale in a URL, and a resolver that picks the locale of a request. It
also tracks which translations are out of date and can translate the gap with an LLM. This page
localizes the `podcasts` project into English, Spanish and German. The English catalogs are the
source, and the other two follow them.

## Adding the Module {#adding-the-module}

```bash
lw add i18n
```

`lw add` writes `modules.i18n` in `launchwright.config.ts` with `{ locales: ['en'] }`, because
`locales` has no default. The module requires only `kernel` and has no env keys.

## Configuration {#configuration}

The config section is `i18n`. The `podcasts` project supports three locales and keeps its catalogs
in `locales/`:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    // ...
    i18n: { locales: ['en', 'es', 'de'], defaultLocale: 'en' },
  },
});
```

| Key | Default | What it does |
|---|---|---|
| `locales` | required | The supported BCP 47 tags, in picker order. Each tag needs a row in the registry. |
| `defaultLocale` | the first locale | The last step of the locale choice. |
| `sourceLocale` | `defaultLocale` | The language of the catalogs. Every key falls back to it. |
| `legacy` | `{}` | An old URL segment mapped to a supported locale, such as `{ "zh": "zh-TW" }`. |
| `cookie` | `lw_locale` | The cookie that holds the stored choice of the reader. |
| `messagesDir` | `locales` | The catalog folder. |
| `extraLocales` | `[]` | Registry rows to add or replace: `{ tag, name, endonym, dir }`. |
| `translateBatch` | `40` | The keys of one LLM call of `lw i18n translate`. |

A missing `locales` key, a tag with no registry row, a default or source locale outside the list,
and a bad `legacy` entry each fail the boot with a `BootError` that names the key. The registry
knows regional tags such as `de-DE` and the bare language codes. A tag without a row uses the row of its base
language, so `de-AT` is German. Add a language that the registry lacks with `extraLocales`.

## Message Catalogs {#message-catalogs}

A catalog is one JSON file for each locale and namespace: `<messagesDir>/<locale>/<namespace>.json`.
A message key is `<namespace>.<path>`, so `episodes.new.title` is the path `new.title` in
`locales/en/episodes.json`. The `podcasts` source catalog is:

```json
{
  "new": { "title": "New episode: {title}" },
  "count": "{count, plural, one {# episode} other {# episodes}}"
}
```

The Spanish file `locales/es/episodes.json` has the same keys:

```json
{
  "new": { "title": "Nuevo episodio: {title}" },
  "count": "{count, plural, one {# episodio} other {# episodios}}"
}
```

### ICU Messages {#icu-messages}

Messages use ICU MessageFormat. An argument is `{name}`. A `plural` message picks a branch by
the number and the rules of the locale, and `#` is the number. `select` and `selectordinal`
work the same way. A text that is not valid ICU fails with `i18n.message.invalid`.

### Loading and Reading Messages {#loading-and-reading-messages}

`i18nProvider` binds the tokens `MESSAGES`, `LOCALE_RESOLVER` and `LOCALE_REGISTRY`. The node app
imports it from `@launchwrighthq/i18n/server`. That entry also holds the catalog file functions
(`fileLoader`, `readCatalogs`, `writeCatalog`, `readManifest`, `writeManifest`) and the LLM
translation. The root `@launchwrighthq/i18n` is browser-safe: it holds the translator
(`createMessages`), the catalog types and the locale helpers, and it loads no `node:` module.

Call `loadNamespace` before `t`. It loads the namespace for the locale and for the source locale, once:

```ts
import { MESSAGES } from '@launchwrighthq/i18n';

const messages = app.get(MESSAGES);
await messages.loadNamespace('es', 'episodes');

messages.t('es', 'episodes.count', { count: 5 }); // '5 episodios'
messages.t('es', 'episodes.new.title', { title: 'Folge 42' });
```

When the locale has no text for a key, `t` uses the text of the source locale. When neither has the
key, it returns the key. `t` on a namespace that no locale loaded throws `i18n.namespace.not_loaded`.
`messages.has(locale, key)` is true only when the locale has its own text, and
`messages.translator(locale)` returns `t` bound to one locale.

> [!NOTE]
> A runtime without a file system, such as an edge app, binds `MESSAGES` again with `createMessages`
> and its own `import()` loader. The provider uses `fileLoader(messagesDir)` of
> `@launchwrighthq/i18n/server`.

## Choosing the Locale of a Request {#choosing-the-locale-of-a-request}

`LOCALE_RESOLVER` picks the locale of a request. `resolve` checks four places in order:

1. The first segment of the path.
2. The stored choice: the `lw_locale` cookie, or the cookie value itself.
3. The best match in `Accept-Language`: the exact tag first, then the base language.
4. The default locale.

```ts
import { LOCALE_RESOLVER } from '@launchwrighthq/i18n';

const resolver = app.get(LOCALE_RESOLVER);
resolver.resolve({ path: '/es/episodes', acceptLanguage: 'de' }); // 'es'
resolver.resolve({ path: '/episodes', acceptLanguage: 'de-AT,en;q=0.5' }); // 'de'
```

When the `http` module is installed, the `i18n` provider binds the `http` locale resolver to this one.
The routes of `http` and the URLs of [SEO](seo.md) then use one list. A project that binds its own
`http` resolver keeps it.

A handler of `http` reads the locale of the request as `ctx.locale`. In a group with
`locales: 'prefix'` it comes from the path segment. In a group with `locales: 'none'` it comes from
`LOCALE_RESOLVER.resolve(req)`.

### Locale Segments {#locale-segments}

A locale in a URL path is lower case. It is the base language when one supported locale has that
base: `de` is `/de`, and a tag such as `ru-RU` is `/ru`. When two supported locales share a base,
each uses its full tag, so `zh-CN` is `/zh-cn`. The rule comes from the `locales` list.

`resolver.segment(locale)` gives the segment, and `resolver.fromSegment(segment)` reads it in any
case, in the full-tag form, or in a `legacy` form. The `http` module redirects with a 301 when a
request uses another form than `segment(locale)`. The `legacy` map keeps an old short segment
working after a sibling language made it ambiguous.

### The Edge Segment Module {#the-edge-segment-module}

An edge app cannot import the module. Write the rule as a standalone ES module with no imports:

```bash
lw i18n segments --out edge/i18n.segments.mjs
```

The file holds the computed tables. `--locales`, `--default` and `--legacy seg=TAG` set the
inputs, and `--dir` names the catalog folder. Without `--locales`, the catalog folders give the
list. The default output is `i18n.segments.mjs`.

## Keeping Translations Current {#keeping-translations-current}

Catalogs fall behind the source. The module finds the gap with hashes and can fill it with a model.

### Drift Hashes {#drift-hashes}

`lw i18n hashes` writes `locales/i18n.hashes.json`. It holds an FNV-1a hash for each source key,
and you commit it beside the catalogs. Write it when every translation is current.

```bash
lw i18n hashes
lw i18n check
```

`lw i18n check` compares the catalogs with the manifest. It prints one line for each finding, in
three forms:

```text
drifted episodes.count
missing es episodes.new.title
invalid de episodes.count: <ICU parse error>
```

When there is no finding, the command prints the success line:

```text
<n> keys checked, no findings
```

`<n>` is the number of keys in the manifest. `drifted` means the source text changed since the manifest. `missing` means a locale has no text for
a key. `invalid` means a locale text is not valid ICU. The command exits 1 on a finding, and when
the manifest does not exist. Run it in CI, so a source change without a translation fails the build.

### Translating with an LLM {#translating-with-an-llm}

The translation run needs the `llm` module, an optional peer. It builds a work list for each target
locale: the source keys that the locale lacks, the keys that drifted, and the keys whose text is not
valid ICU. It sends the work in batches of `i18n.translateBatch` keys (default 40) to the `llm` task
`i18n.translate`.

```ts
llm: { tasks: { 'i18n.translate': 'anthropic' } },
```

```bash
lw i18n translate --locale de --dry-run
lw i18n translate --locale de
```

`--dry-run` prints the work per locale and writes nothing. Without `--locale`, the run covers every
locale of `i18n.locales`. Each answer must be valid ICU and must keep the placeholders of the
source: the argument names and the rich-text tags. The plural branches may differ, because German
and Russian have other categories than English. A rejected answer is printed as
`rejected <locale> <key>: <reason>` and not written, so the key stays on the work list. The command
exits 1 when it rejects an answer.

A project replaces the prompt `i18n/translate` with its own `i18n/translate.prompt` in
`llm.prompts.dir`. To run the translation in the background, dispatch the job:

```ts
import { translateJob } from '@launchwrighthq/i18n/server';
import { QUEUE } from '@launchwrighthq/queue';

await app.get(QUEUE).dispatch(translateJob, { locales: ['de'] });
```

The provider registers `translateJob` (`i18n.translate`) with the queue when the app has both the
`queue` and the `llm` services. See [Queues](queues.md) for the worker.

## Localization in Python {#localization-in-python}

`launchwright-i18n` reads the same `i18n` section and the same registry. It formats the same
messages with its own ICU subset: arguments, `number`, `plural`, `selectordinal` and `select`. Dates,
times, number skeletons and rich-text tags are TypeScript only, and Python raises
`i18n.icu.unsupported` for them.

```python
from launchwright.i18n import Messages, file_loader

messages = Messages('en', file_loader('locales'))
messages.load_namespace('es', 'episodes')
messages.t('es', 'episodes.count', {'count': 5})  # '5 episodios'
```

`I18nProvider` provides the `LocaleRegistry`, the `LocaleResolver` and `Messages`. The resolver
has the call `resolve(path, cookie=..., accept_language=...)`.

## Reference {#reference}

- [Module i18n](../reference/modules/i18n.md): every config key, export and command.
- [SEO](seo.md): the `hreflang` links that use the locale list.
- [Telegram](telegram.md): the menu and replies of a bot use `i18n` keys.
- [Mail](mail.md): the locales of a mail template.
