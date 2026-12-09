// ICU messages in namespaces, loaded one namespace at a time, with a fallback to the
// source locale (English) per key.
//
// A key is `<namespace>.<path>`: `common.nav.home` is `nav.home` in namespace `common`, which is
// the file `<dir>/<locale>/common.json` for the file loader. The drift manifest uses the same keys.
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel/errors';
import { IntlMessageFormat } from 'intl-messageformat';

/** A nested dictionary of one namespace. Leaves are ICU messages. */
export interface Catalog {
  [key: string]: string | Catalog;
}

/** The values that a message can read. */
export type MessageValues = Record<string, string | number | boolean | Date | null | undefined>;

/** Loads one namespace of one locale. Undefined means the locale has no file for it. */
export type NamespaceLoader = (locale: string, namespace: string) => Promise<Catalog | undefined>;

export interface MessagesOptions {
  /** The locale that every other locale falls back to, key by key. */
  sourceLocale: string;
  loader?: NamespaceLoader;
  /** Called when a key falls back to the source locale, or is missing in both. */
  onMissing?: (info: { locale: string; key: string; fellBackTo: string | null }) => void;
}

export interface Messages {
  readonly sourceLocale: string;
  /** Loads a namespace for `locale` and the source locale. Calls for a loaded namespace return at once. */
  loadNamespace(locale: string, namespace: string): Promise<void>;
  /** Adds a namespace that is already in memory. It replaces the loaded one. */
  add(locale: string, namespace: string, catalog: Catalog): void;
  isLoaded(locale: string, namespace: string): boolean;
  /** True when `locale` has its own text for `key`. */
  has(locale: string, key: string): boolean;
  /**
   * The formatted message. Falls back to the source locale per key, then returns the key.
   * Throws `i18n.namespace.not_loaded` when neither locale has loaded the namespace.
   */
  t(locale: string, key: string, values?: MessageValues): string;
  /** `t` bound to one locale. */
  translator(locale: string): (key: string, values?: MessageValues) => string;
}

const NAMESPACE = /^[A-Za-z0-9_-]+$/;

/** Splits `ns.path` into its namespace and path. */
export function splitKey(key: string): { namespace: string; path: string } {
  const at = key.indexOf('.');
  if (at <= 0 || at === key.length - 1) {
    throw new LaunchwrightError('i18n.key.invalid', `message key "${key}" must be <namespace>.<path>`, { context: { key } });
  }
  return { namespace: key.slice(0, at), path: key.slice(at + 1) };
}

/** Every leaf of a catalog, flattened to `prefix.path` with its text. */
export function flattenCatalog(catalog: Catalog, prefix = '', out: Map<string, string> = new Map()): Map<string, string> {
  for (const [key, value] of Object.entries(catalog)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else if (value !== null && typeof value === 'object') flattenCatalog(value, path, out);
  }
  return out;
}

function assertNamespace(namespace: string): void {
  if (!NAMESPACE.test(namespace)) {
    throw new LaunchwrightError('i18n.namespace.invalid', `namespace "${namespace}" must match ${NAMESPACE.source}`, { context: { namespace } });
  }
}

function compile(locale: string, message: string, key: string): IntlMessageFormat {
  try {
    return new IntlMessageFormat(message, locale);
  } catch (cause) {
    throw new LaunchwrightError('i18n.message.invalid', `message ${key} (${locale}) is not valid ICU`, { cause, context: { key, locale } });
  }
}

/** The parse error of an ICU message, or undefined when the message is valid. */
export function messageSyntaxError(locale: string, message: string): string | undefined {
  try {
    new IntlMessageFormat(message, locale);
    return undefined;
  } catch (error) {
    // The parse error is the answer here, not a failure of this function.
    return messageOf(error);
  }
}

/** Formats one ICU message. Throws `i18n.message.invalid` or `i18n.message.format` with the cause. */
export function formatMessage(locale: string, message: string, values: MessageValues = {}, key = '(inline)'): string {
  return run(compile(locale, message, key), locale, values, key);
}

function run(compiled: IntlMessageFormat, locale: string, values: MessageValues, key: string): string {
  try {
    const out = compiled.format<string>(values as Record<string, string | number | boolean | Date | null | undefined>);
    return Array.isArray(out) ? out.join('') : String(out);
  } catch (cause) {
    throw new LaunchwrightError('i18n.message.format', `message ${key} (${locale}) cannot be formatted`, { cause, context: { key, locale } });
  }
}

/** Builds the message store. */
export function createMessages(options: MessagesOptions): Messages {
  const { sourceLocale } = options;
  const catalogs = new Map<string, Map<string, string>>();
  const pending = new Map<string, Promise<void>>();
  const compiled = new Map<string, IntlMessageFormat>();
  const id = (locale: string, namespace: string): string => `${locale}\u0000${namespace}`;

  function add(locale: string, namespace: string, catalog: Catalog): void {
    assertNamespace(namespace);
    catalogs.set(id(locale, namespace), flattenCatalog(catalog));
    for (const cacheKey of compiled.keys()) if (cacheKey.startsWith(`${id(locale, namespace)}\u0000`)) compiled.delete(cacheKey);
  }

  async function loadOne(locale: string, namespace: string): Promise<void> {
    if (catalogs.has(id(locale, namespace))) return;
    const loader = options.loader;
    if (!loader) {
      throw new LaunchwrightError('i18n.loader.missing', `namespace ${namespace} (${locale}) is not loaded and no loader is set`, {
        context: { locale, namespace },
      });
    }
    let catalog: Catalog | undefined;
    try {
      catalog = await loader(locale, namespace);
    } catch (cause) {
      throw new LaunchwrightError('i18n.namespace.load', `cannot load namespace ${namespace} (${locale})`, { cause, context: { locale, namespace } });
    }
    if (catalog === undefined && locale === sourceLocale) {
      throw new LaunchwrightError('i18n.namespace.missing', `the source locale ${locale} has no namespace ${namespace}`, {
        context: { locale, namespace },
      });
    }
    add(locale, namespace, catalog ?? {});
  }

  function load(locale: string, namespace: string): Promise<void> {
    assertNamespace(namespace);
    const key = id(locale, namespace);
    if (catalogs.has(key)) return Promise.resolve();
    let promise = pending.get(key);
    if (!promise) {
      promise = loadOne(locale, namespace).finally(() => pending.delete(key));
      pending.set(key, promise);
    }
    return promise;
  }

  function lookup(locale: string, namespace: string, path: string): string | undefined {
    return catalogs.get(id(locale, namespace))?.get(path);
  }

  function format(locale: string, namespace: string, path: string, message: string, values: MessageValues, key: string): string {
    const cacheKey = `${id(locale, namespace)}\u0000${path}`;
    let fn = compiled.get(cacheKey);
    if (!fn) {
      fn = compile(locale, message, key);
      compiled.set(cacheKey, fn);
    }
    return run(fn, locale, values, key);
  }

  function t(locale: string, key: string, values: MessageValues = {}): string {
    const { namespace, path } = splitKey(key);
    if (!catalogs.has(id(locale, namespace)) && !catalogs.has(id(sourceLocale, namespace))) {
      throw new LaunchwrightError('i18n.namespace.not_loaded', `namespace ${namespace} is not loaded for ${locale}; await loadNamespace() first`, {
        context: { locale, namespace, key },
      });
    }
    const own = lookup(locale, namespace, path);
    if (own !== undefined) return format(locale, namespace, path, own, values, key);
    const source = locale === sourceLocale ? undefined : lookup(sourceLocale, namespace, path);
    options.onMissing?.({ locale, key, fellBackTo: source === undefined ? null : sourceLocale });
    if (source !== undefined) return format(sourceLocale, namespace, path, source, values, key);
    return key;
  }

  return {
    sourceLocale,
    async loadNamespace(locale, namespace) {
      await Promise.all([load(sourceLocale, namespace), locale === sourceLocale ? undefined : load(locale, namespace)]);
    },
    add,
    isLoaded: (locale, namespace) => catalogs.has(id(locale, namespace)),
    has: (locale, key) => {
      const { namespace, path } = splitKey(key);
      return lookup(locale, namespace, path) !== undefined;
    },
    t,
    translator: (locale) => (key, values) => t(locale, key, values),
  };
}
