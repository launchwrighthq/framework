// The app of a parity run: the QA app of config `qa.app`, booted on the QA world with the built
// bundles, and served on a loopback port. With `--url` the app boots for its route table only.
import { pathToFileURL } from 'node:url';
import { qaConfig, type QaConfig, withAppPaths } from '@launchwrighthq/qa-engine';
import { listenQaApp, listWorld, loadAppEntry, loadRegistry, openWorld, qaDatabase, qaFakeBots, readCheckout, registryHash } from '@launchwrighthq/qa-engine/world';
import { type App, LaunchwrightError, type Token } from '@launchwrighthq/kernel';
import { requirePeer } from '../../services/peers.mts';
import type { PageFacts, PageRoute } from './targets.mts';

/** The part of the http module that the run reads. */
interface HttpPeer {
  pageRoutesOf(app: unknown): readonly PageRoute[];
  LOCALE_RESOLVER: Token<{ resolve(req: Request): string; segment(locale: string): string }>;
}

export interface QaServer {
  /** The loopback origin of the served app. Absent when the app does not listen. */
  origin?: string;
  routes: readonly PageRoute[];
  qa: QaConfig;
  /** The fake token of the first bot of config `telegram.bots`, which signs a Mini App launch. */
  botToken?: string;
  /** The first persona of the world files. */
  persona?: string;
  /** The path segment of the default locale, when the app resolves locales. */
  localeSegment?: string;
  close(): Promise<void>;
}

export interface OpenQaServerOptions {
  root: string;
  sections: Record<string, unknown>;
  env: string;
  /** False boots the app for its route table only, and a missing bundle does not stop the boot. */
  listen: boolean;
}

/** `sections` with config `client.ssr.missingBundle` set to `skip`. */
function skipMissingBundle(sections: Record<string, unknown>): Record<string, unknown> {
  const client = (sections.client ?? {}) as { ssr?: Record<string, unknown> };
  return { ...sections, client: { ...client, ssr: { ...client.ssr, missingBundle: 'skip' } } };
}

/** The segment of the locale of a request with no cookie and no `Accept-Language`: the default locale. */
function defaultLocaleSegment(app: Pick<App, 'has' | 'get'>, http: HttpPeer): string | undefined {
  if (!app.has(http.LOCALE_RESOLVER)) return undefined;
  const resolver = app.get(http.LOCALE_RESOLVER);
  return resolver.segment(resolver.resolve(new Request('http://127.0.0.1/')));
}

function qaSection(sections: Record<string, unknown>): QaConfig {
  const parsed = qaConfig.safeParse(sections.qa ?? {});
  if (!parsed.success) {
    throw new LaunchwrightError('qa.config.invalid', `Config section qa is invalid: ${parsed.error.issues.map((i) => `qa.${i.path.join('.')} ${i.message}`).join('; ')}`);
  }
  return withAppPaths(parsed.data, sections);
}

/** Boots the QA app on the QA world, and serves it on 127.0.0.1 when `o.listen` is true. `close` stops both. */
export async function openQaServer(o: OpenQaServerOptions): Promise<QaServer> {
  const qa = qaSection(o.sections);
  const registry = await loadRegistry(o.root);
  const hash = registryHash(listWorld(registry));
  const overlay = { root: o.root, database: qaDatabase(o.sections, await readCheckout(o.root)), telegramUrl: qa.telegramUrl, registryHash: hash };
  const http = await requirePeer<HttpPeer>('@launchwrighthq/http', 'qa.ssr.http', 'lw qa ssr reads the page routes of the http module, which is not installed. Run lw add http.');
  const entry = await loadAppEntry(o.root, qa);
  const world = await openWorld(entry, o.listen ? o.sections : skipMissingBundle(o.sections), o.env, overlay);
  try {
    const handler = entry.serve(world.app);
    const listening = o.listen ? await listenQaApp(handler, world.app, 0) : undefined;
    const botToken = qaFakeBots(o.sections, hash)[0]?.token;
    const persona = listWorld(registry).find((e) => e.kind === 'persona')?.id;
    const localeSegment = defaultLocaleSegment(world.app, http);
    return {
      ...(listening === undefined ? {} : { origin: `http://127.0.0.1:${listening.port}` }),
      routes: http.pageRoutesOf(world.app),
      qa,
      ...(botToken === undefined ? {} : { botToken }),
      ...(persona === undefined ? {} : { persona }),
      ...(localeSegment === undefined ? {} : { localeSegment }),
      async close() {
        await listening?.close();
        await world.close();
      },
    };
  } catch (err) {
    await world.close();
    throw err;
  }
}

function factsOf(mod: { ssr?: unknown; examples?: unknown }): PageFacts {
  const examples = Array.isArray(mod.examples) ? mod.examples.filter((e): e is string => typeof e === 'string') : undefined;
  return { ...(typeof mod.ssr === 'boolean' ? { ssr: mod.ssr } : {}), ...(examples === undefined ? {} : { examples }) };
}

/** The `ssr` and `examples` exports of each page of the built server bundle `file`. */
export async function bundlePages(file: string): Promise<Record<string, PageFacts>> {
  const mod = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as { pages?: Record<string, unknown> };
  if (typeof mod.pages !== 'object' || mod.pages === null) {
    throw new LaunchwrightError('qa.ssr.bundle', `${file} exports no pages. Build the app again with lw build.`, { context: { file } });
  }
  const out: Record<string, PageFacts> = {};
  for (const [name, source] of Object.entries(mod.pages)) {
    const page = typeof source === 'function' ? await (source as () => Promise<unknown>)() : source;
    out[name] = factsOf((page ?? {}) as { ssr?: unknown; examples?: unknown });
  }
  return out;
}
