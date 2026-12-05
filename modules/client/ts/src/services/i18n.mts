// The i18n runtime of client code, on the ICU messages of the `i18n` module. The server loads the
// namespaces of a page and puts their catalogs into the page; the client adds them to its own
// messages, so the first render needs no catalog request.
import { type Catalog, createMessages, type Messages, type MessageValues, type NamespaceLoader } from '@launchwrighthq/i18n';

/** A message function bound to one locale. */
export type Translate = (key: string, values?: MessageValues) => string;

/** The catalogs that a page carries: locale to namespace to catalog. */
export interface CatalogPayload {
  locale: string;
  sourceLocale: string;
  catalogs: Record<string, Record<string, Catalog>>;
}

export interface PageI18nOptions {
  /** Loads one namespace of one locale, for example `fileLoader(messagesDir)` of `i18n`. */
  loader: NamespaceLoader;
  /** The locale that every other locale falls back to. */
  sourceLocale: string;
  /** Namespaces that every page loads, for example `common`. A page adds its own with `export const namespaces`. */
  namespaces?: readonly string[];
}

/** The catalogs of the server, loaded once per locale and namespace. */
export interface CatalogCache {
  prepare(locale: string, namespaces: readonly string[]): Promise<{ t: Translate; payload: CatalogPayload }>;
}

/** The server side: one cache for all requests. */
export function createCatalogCache(opts: PageI18nOptions): CatalogCache {
  const loaded = new Map<string, Catalog | undefined>();
  const id = (locale: string, ns: string): string => `${locale}\u0000${ns}`;
  const loader: NamespaceLoader = async (locale, ns) => {
    const key = id(locale, ns);
    if (!loaded.has(key)) loaded.set(key, await opts.loader(locale, ns));
    return loaded.get(key);
  };
  const messages = createMessages({ sourceLocale: opts.sourceLocale, loader });
  return {
    async prepare(locale, namespaces) {
      const all = [...new Set([...(opts.namespaces ?? []), ...namespaces])];
      await Promise.all(all.map((ns) => messages.loadNamespace(locale, ns)));
      const catalogs: CatalogPayload['catalogs'] = {};
      for (const loc of new Set([locale, opts.sourceLocale])) {
        for (const ns of all) {
          const catalog = loaded.get(id(loc, ns));
          if (catalog === undefined) continue;
          catalogs[loc] = { ...catalogs[loc], [ns]: catalog };
        }
      }
      return { t: messages.translator(locale), payload: { locale, sourceLocale: opts.sourceLocale, catalogs } };
    },
  };
}

/** The i18n runtime of a client. */
export interface ClientI18n {
  readonly locale: string;
  readonly messages: Messages | undefined;
  t: Translate;
  /** Loads one more namespace, for example on navigation. Needs a `loader`. */
  load(namespace: string): Promise<void>;
}

export interface ClientI18nOptions {
  /** Loads a namespace that the page did not carry, for example with `import()`. */
  loader?: NamespaceLoader;
  /** The locale when the page carries no catalogs. */
  locale?: string;
}

/**
 * The client i18n runtime from the catalogs of a page. Without catalogs, `t` gives the key back,
 * so a page with no i18n still renders.
 */
export function createClientI18n(payload: CatalogPayload | undefined, opts: ClientI18nOptions = {}): ClientI18n {
  const locale = payload?.locale ?? opts.locale ?? 'en';
  if (payload === undefined && opts.loader === undefined) {
    return { locale, messages: undefined, t: (key) => key, load: async () => undefined };
  }
  const messages = createMessages({ sourceLocale: payload?.sourceLocale ?? locale, ...(opts.loader !== undefined ? { loader: opts.loader } : {}) });
  for (const [loc, namespaces] of Object.entries(payload?.catalogs ?? {})) {
    for (const [ns, catalog] of Object.entries(namespaces)) messages.add(loc, ns, catalog);
  }
  return {
    locale,
    messages,
    t: messages.translator(locale),
    load: (namespace) => messages.loadNamespace(locale, namespace),
  };
}
