import { type App, CONFIG, LaunchwrightError, optionalPeer, type PeerJobDef, provider, type QueuePeer } from '@launchwrighthq/kernel';
import { type I18nConfig, i18nConfig } from './config.mts';
import { translateJob, type TranslatePayload } from './jobs/translate.job.mts';
import { fileLoader } from './services/files.mts';
import { LLM_PACKAGE, type LlmModule } from './services/llm.mts';
import { createMessages } from './services/messages.mts';
import { httpPeer } from './services/peers.mts';
import { createLocaleRegistry } from './services/registry.mts';
import { createLocaleResolver, type I18nResolver } from './services/resolver.mts';
import { LOCALE_REGISTRY, LOCALE_RESOLVER, MESSAGES } from './tokens.mts';

/** The members of `@launchwrighthq/queue` that register the translation job. */
type QueueModule = QueuePeer<{ register(def: PeerJobDef<TranslatePayload>): unknown }>;
/** A variable specifier, so a client bundle that reaches this file does not pull `queue`. */
const QUEUE_PACKAGE = '@launchwrighthq/queue';

/** Checks the locale lists against the registry. Throws `LaunchwrightError` with `context.key`. */
function checkConfig(cfg: I18nConfig, describe: (tag: string) => unknown): void {
  for (const tag of cfg.locales) {
    if (describe(tag) === undefined) {
      throw new LaunchwrightError('i18n.locales.unknown', `i18n.locales: "${tag}" is not in the locale registry; add a row with i18n.extraLocales`, {
        context: { key: 'i18n.locales', tag },
      });
    }
  }
  if (cfg.sourceLocale !== undefined && !cfg.locales.includes(cfg.sourceLocale)) {
    throw new LaunchwrightError('i18n.source.unknown', `i18n.sourceLocale: "${cfg.sourceLocale}" is not in i18n.locales`, {
      context: { key: 'i18n.sourceLocale' },
    });
  }
}

/**
 * When the `http` module is installed, binds its LOCALE_RESOLVER to this resolver, so the routes that
 * `http` mounts and the URLs that `seo` writes use one locale list. A project that bound its own
 * `http` resolver keeps it. `http` is an optional peer, so a missing package is not an error.
 */
async function bindHttpResolver(app: App, resolver: I18nResolver): Promise<void> {
  const http = await httpPeer();
  if (http === undefined) return;
  // http binds a default resolver; replace only that one, never a resolver a project bound.
  if (app.has(http.LOCALE_RESOLVER) && app.get(http.LOCALE_RESOLVER) !== http.defaultLocaleResolver) return;
  app.instance(http.LOCALE_RESOLVER, {
    supported: resolver.supported,
    segment: (locale: string) => resolver.segment(locale),
    resolve: (req: Request) =>
      resolver.resolve({
        path: new URL(req.url).pathname,
        ...(req.headers.get('cookie') === null ? {} : { cookie: req.headers.get('cookie') as string }),
        ...(req.headers.get('accept-language') === null ? {} : { acceptLanguage: req.headers.get('accept-language') as string }),
      }),
  });
}

/**
 * Registers the `i18n.translate` job with the queue when the app has both the `queue` and the `llm`
 * services, so a worker runs it and `QUEUE.dispatch(translateJob, {})` queues it.
 */
async function registerTranslateJob(app: App): Promise<void> {
  const queue = await optionalPeer<QueueModule>(QUEUE_PACKAGE, () => import(/* @vite-ignore */ QUEUE_PACKAGE));
  if (queue === undefined || !app.has(queue.QUEUE)) return;
  const llm = await optionalPeer<LlmModule>(LLM_PACKAGE, () => import(/* @vite-ignore */ LLM_PACKAGE));
  if (llm === undefined || !app.has(llm.LLM)) return;
  app.get(queue.QUEUE).register(translateJob);
}

/**
 * Binds LOCALE_RESOLVER, MESSAGES and LOCALE_REGISTRY. MESSAGES reads `<messagesDir>/<locale>/<ns>.json`;
 * a project on a runtime without a file system binds MESSAGES again with its own loader.
 */
export const i18nProvider = provider({
  name: 'i18n',
  requires: ['kernel'],
  config: { section: 'i18n', schema: i18nConfig },
  register(app) {
    const cfg = (): I18nConfig => app.get(CONFIG).section<I18nConfig>('i18n');
    app.singleton(LOCALE_REGISTRY, () => createLocaleRegistry(cfg().extraLocales));
    app.singleton(LOCALE_RESOLVER, (c) =>
      createLocaleResolver({
        locales: cfg().locales,
        ...(cfg().defaultLocale === undefined ? {} : { defaultLocale: cfg().defaultLocale }),
        legacy: cfg().legacy,
        cookie: cfg().cookie,
        registry: c.get(LOCALE_REGISTRY),
      }),
    );
    app.singleton(MESSAGES, (c) =>
      createMessages({ sourceLocale: cfg().sourceLocale ?? c.get(LOCALE_RESOLVER).defaultLocale, loader: fileLoader(cfg().messagesDir) }),
    );
  },
  async boot(app) {
    const cfg = app.get(CONFIG).section<I18nConfig>('i18n');
    checkConfig(cfg, (tag) => app.get(LOCALE_REGISTRY).describe(tag));
    const resolver = app.get(LOCALE_RESOLVER);
    app.get(MESSAGES);
    await bindHttpResolver(app, resolver);
    await registerTranslateJob(app);
  },
});
