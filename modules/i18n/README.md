# i18n

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `i18n` module gives ICU messages in namespaces that load on demand, a locale registry, one
locale segment rule for the server, the edge app and the client, a request locale resolver for
`http`, translation drift hashes and an LLM translation job. Messages use ICU MessageFormat (spec D15).

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/i18n` | `import { createLocaleResolver } from '@launchwrighthq/i18n'` |
| TS, server only | `@launchwrighthq/i18n/server` | `import { i18nProvider } from '@launchwrighthq/i18n/server'` |
| Python | `launchwright-i18n` | `from launchwright.i18n import LocaleResolver` |

The TS root is browser-safe. It holds the translator (`createMessages`), the catalog types and
the locale helpers, and no file that it loads imports a `node:` module or names
`@launchwrighthq/llm`. `@launchwrighthq/i18n/server` holds `i18nProvider`, `translateJob`, the
catalog files (`fileLoader`, `readCatalogs`, `readManifest`, `writeCatalog`, `writeManifest`), the
translation run (`translateCatalogs`) and the LLM translation (`translateProject`, `llmTranslator`).

## Locale registry

`ts/src/services/locales.json` holds one row per BCP 47 tag: the tag, the English name, the
endonym and the text direction (`ltr` or `rtl`). It holds regional tags such as `de-DE` and
bare language codes such as `de`, sorted by tag. The Python package reads the same file through a
symbolic link. A tag that has no row uses the row of its base language, so `de-AT` is German.
A project adds or replaces rows with `extraLocales`.

The file also holds `languageAliases` (`fil` to `tl`, `iw` to `he`) and `subtagHints`. A hint
picks a locale when several locales share a base: `zh-Hant` and `zh-HK` go to `zh-TW`, other
`zh` tags go to `zh-CN`.

## Segment rule

A locale in a URL path is lower case. It is the base language when exactly one supported
locale has that base (`ru-RU` is `/ru`). It is the full tag when more than one locale has the
base (`zh-CN` is `/zh-cn`). The rule is computed from the list. The `legacy` map keeps an old
short segment working after a sibling made it ambiguous (`zh` to `zh-TW`).

`fromSegment` accepts any case, the full tag and a legacy segment. The `http` module compares
the request segment with `segment(locale)` and sends a 301 when they differ.

`lw i18n segments` writes the rule as a standalone ES module with no imports, for the edge app.
The file holds the computed tables. `ts/tests/unit/services/standalone.test.mts` imports the written file
and compares it with the module for every supported locale and every input.

## Resolver

`createLocaleResolver(config)` implements the `LocaleResolver` interface of `http`
(`supported`, `resolve`, `segment`, `fromSegment`) by shape, with no import of `http`.
`resolve({ path, cookie, acceptLanguage })` takes, in order:

1. the locale of the first path segment;
2. the stored choice: `cookie` is the `Cookie` header (the resolver reads the `lw_locale`
   cookie) or the stored value itself;
3. the best `Accept-Language` range that matches a supported locale (exact tag, then base
   language with the hints above);
4. the default locale.

## Messages

A key is `<namespace>.<path>`. `common.nav.home` is `nav.home` in the file
`<messagesDir>/<locale>/common.json`. Call `loadNamespace(locale, ns)` before `t()`. It loads
the namespace for the locale and for the source locale, once. The loader is injected: the
provider uses `fileLoader(messagesDir)`, and a client passes its own `import()` loader.

`t(locale, key, values)` uses the text of the locale. When the locale has no text for the key,
it uses the source locale text (English) and calls `onMissing`. When neither has the key, it
returns the key. `t()` on a namespace that is not loaded throws `i18n.namespace.not_loaded`.

The Python side formats the same messages with its own ICU subset: arguments, `number` (no
style, `integer`, `percent`), `plural` (with `offset`, `=N` and `#`), `selectordinal`, `select`
and the apostrophe rules. Plural rules and number symbols come from CLDR through `babel`.
`fixtures/icu-cases.json` holds 48 cases that both sides must format to the same string.
Dates, times, number skeletons and rich-text tags are TS only; Python raises
`i18n.icu.unsupported`.

## Drift hashes

`sourceHashes(namespaces)` gives each source leaf `namespace.path` an FNV-1a 32-bit hash (over
UTF-16 code units). The manifest `i18n.hashes.json` is committed beside the
catalogs. A diff on it is the translation work list.

## Commands

| Command | What it does |
|---|---|
| `lw i18n segments [--dir DIR] [--locales a,b] [--default TAG] [--legacy seg=TAG] [--out FILE]` | Writes the standalone segment module (default `i18n.segments.mjs`). Without `--locales`, the catalog folders give the list. |
| `lw i18n hashes [--dir DIR] [--source TAG] [--manifest FILE]` | Writes the manifest of the source catalogs (default `DIR/i18n.hashes.json`). |
| `lw i18n check [--dir DIR] [--source TAG] [--manifest FILE] [--locales a,b]` | Prints `drifted <key>`, `missing <locale> <key>` and `invalid <locale> <key>: <reason>`. Exit 1 on a finding or when the manifest is missing. |
| `lw i18n translate [--locale a,b] [--dry-run]` | Runs the LLM translation (below) over `i18n.messagesDir` and `i18n.locales`. Prints the work per locale, `rejected <locale> <key>: <reason>` and each written file. Exit 1 when an answer is rejected. |

`DIR` is `locales` by default. The source locale is the one `en` folder when `--source` is not given.

## Config keys

Section `i18n`. Python reads the same keys.

| Key | Default | Meaning |
|---|---|---|
| `locales` | required | The supported BCP 47 tags, in picker order. Each must have a registry row. |
| `defaultLocale` | the first locale | The last step of `resolve`. |
| `sourceLocale` | `defaultLocale` | The language of the catalogs and the fallback of every key. |
| `legacy` | `{}` | Old segment to supported locale, for example `{ "zh": "zh-TW" }`. |
| `cookie` | `lw_locale` | The cookie that holds the stored choice. |
| `messagesDir` | `locales` | The catalog folder of the file loader. |
| `extraLocales` | `[]` | Registry rows to add or replace: `{ tag, name, endonym, dir }`. |
| `translateBatch` | `40` | The keys of one LLM call of `lw i18n translate`. |

A missing `locales` key, a default or source locale outside the list, a tag with no registry
row and a bad legacy entry each fail boot with `BootError` that names the key.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { LOCALE_RESOLVER, MESSAGES } from '@launchwrighthq/i18n';
import { i18nProvider } from '@launchwrighthq/i18n/server';

const app = createApp({
  providers: [i18nProvider],
  config: { i18n: { locales: ['en-US', 'ru-RU', 'zh-CN', 'zh-TW'], legacy: { zh: 'zh-TW' } } },
});
await app.boot();

const locale = app.get(LOCALE_RESOLVER).resolve({ path: '/ru/explore', acceptLanguage: 'de' }); // 'ru-RU'
const messages = app.get(MESSAGES);
await messages.loadNamespace(locale, 'common');
messages.t(locale, 'common.files', { count: 5 }); // '5 файлов'
```

## LLM translation

The translation run (spec 2.11.7) needs the `llm` module, an optional peer. It reads the catalogs
and the drift manifest, and makes a work list per target locale:

- each source key that the locale does not have;
- each source key whose text drifted since the manifest (no key drifts when there is no manifest);
- each key whose locale text is not valid ICU.

A source message that is not valid ICU is left out; `lw i18n check` reports it. The run sends the
work in batches of 40 keys to the `llm` task `i18n.translate`, with the prompt `i18n/translate`. The
prompt ships in `ts/prompts/i18n/` in the prompt format of `llm`, with an answer schema. A
project replaces it with its own `i18n/translate.prompt` in `llm.prompts.dir`. Each call passes the
target locale, so an `llm.overrides` entry with `when.locale` routes one language to its own chain.

Each answer must parse as ICU and must have the placeholders of the source: the argument names
(`{name}`, `{count, plural, ...}`) and the rich-text tags. The plural categories can differ, so a
Russian `few` branch is correct. A rejected answer is reported and not written, so the key stays on
the work list. Accepted texts go into `<messagesDir>/<locale>/<namespace>.json` in the key order of
the source. A run over all `i18n.locales` with no rejected answer writes the new manifest, when
one exists.

Configure the task chain in the `llm` section, for example `tasks: { 'i18n.translate': 'anthropic' }`.

| Part | What it does |
|---|---|
| `translateJob` | The queue job `i18n.translate`, payload `{ locales?, dryRun? }`. The provider registers it with the queue at boot when the app has both `QUEUE` and `LLM`. |
| `translateProject(container, opts)` | One run over the config of a booted app. |
| `translateCatalogs(opts)` | One run over a folder with any `Translator`. |
| `translationWork`, `translationError`, `placeholdersOf` | The work list and the answer checks. |

```ts
import { QUEUE } from '@launchwrighthq/queue';
import { translateJob } from '@launchwrighthq/i18n/server';

await app.get(QUEUE).dispatch(translateJob, { locales: ['de-DE'] });
```

`lw i18n translate` uses the app that `lw` gives it. Without one, it boots the `db`, `secrets` and
`cache` (when the config has their sections), `llm` and `i18n` providers from the project config.

## Not in this module yet

The root redirect and the 301 for a wrong case or a trailing slash belong to `http`, which calls
this resolver.

## With the http module

When `@launchwrighthq/http` is installed, the `i18n` provider binds the `http` `LOCALE_RESOLVER` at
boot. The routes that `http` mounts and the URLs that `seo` writes then use one locale list. A
project that binds its own `http` resolver in its provider keeps it.

## Links

- Reference: [i18n](../../docs/site/reference/modules/i18n.md).
- Guide: [Localization](../../docs/site/digging-deeper/localization.md).
