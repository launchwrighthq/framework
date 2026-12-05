// The og:image of a page: a route group, a route or a `pages()` entry names a renderer
// template and the props it takes from the page data. The head gets `og:image` and
// `twitter:image` with the immutable hashed URL of `renderer.url()`.
import type { RouteEntry } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { escapeXml } from './escape.mts';

/**
 * The og:image option of a route group, a route or a page: `{ template, props(data) }`. It is a type
 * alias, so a value of it fits `og` of the `http` group options (`GroupOg`).
 */
export type OgOption<D = any> = {
  /** A renderer template id, for example `og.article` or `og.article.wide`. */
  template: string;
  /** The props of the template from the page data. Add `brand` here for the tenant brand. */
  props: (data: D) => unknown;
  /** The `og:image:alt` and `twitter:image:alt` text. */
  alt?: (data: D) => string | undefined;
  /** The image format. Default `png`. */
  format?: 'png' | 'jpeg' | 'webp';
};

/** Gives a URL and the size of a template: `RendererService` of `@launchwrighthq/renderer` has this shape. */
export interface OgImageSource {
  url(template: string, props: unknown, opts: { locale?: string; format?: 'png' | 'jpeg' | 'webp' }): Promise<string>;
  template(id: string): { readonly size: { readonly width: number; readonly height: number } };
}

/** The og options by route group name, by route id, and the rule of which one wins. */
export interface OgRegistry {
  /** The option of every page in a route group. `name` is the group name, or the dotted path of nested names. */
  group(name: string, option: OgOption): this;
  /** The option of one route id. It wins over its groups. */
  route(id: string, option: OgOption): this;
  /**
   * The option of a route: its `pages()` data `og`, then its id, then `og` of the innermost group
   * that sets one (the `http` group options), then the group names from the innermost.
   */
  find(route: RouteEntry): OgOption | undefined;
}

function isOption(v: unknown): v is OgOption {
  return typeof v === 'object' && v !== null && typeof (v as OgOption).template === 'string' && typeof (v as OgOption).props === 'function';
}

function check(where: string, option: OgOption): OgOption {
  if (!isOption(option)) {
    throw new LaunchwrightError('seo.og.invalid', `The og option of ${where} needs a template id and a props function`, { context: { where } });
  }
  return option;
}

export function createOgRegistry(): OgRegistry {
  const groups = new Map<string, OgOption>();
  const routes = new Map<string, OgOption>();
  const registry: OgRegistry = {
    group(name, option) {
      groups.set(name, check(`group ${name}`, option));
      return registry;
    },
    route(id, option) {
      routes.set(id, check(`route ${id}`, option));
      return registry;
    },
    find(route) {
      const meta = route.meta?.og;
      if (meta !== undefined) return check(`page ${route.path}`, meta as OgOption);
      const own = route.id === undefined ? undefined : routes.get(route.id);
      if (own !== undefined) return own;
      if (route.og !== undefined) return check(`group ${route.groups.join('.') || route.path}`, route.og as OgOption);
      for (let i = route.groups.length; i > 0; i -= 1) {
        const found = groups.get(route.groups.slice(0, i).join('.')) ?? groups.get(route.groups[i - 1] as string);
        if (found !== undefined) return found;
      }
      return undefined;
    },
  };
  return registry;
}

/** One `<meta>` tag: Open Graph tags use `property`, Twitter tags use `name`. */
export type MetaTag = { property: string; content: string } | { name: string; content: string };

const TYPES = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const;

/** The og:image and Twitter card tags of an image URL and its size. */
export function ogImageTags(image: { url: string; width: number; height: number; format?: 'png' | 'jpeg' | 'webp'; alt?: string | undefined }): MetaTag[] {
  const tags: MetaTag[] = [
    { property: 'og:image', content: image.url },
    { property: 'og:image:type', content: TYPES[image.format ?? 'png'] },
    { property: 'og:image:width', content: String(image.width) },
    { property: 'og:image:height', content: String(image.height) },
  ];
  if (image.alt !== undefined) tags.push({ property: 'og:image:alt', content: image.alt });
  tags.push({ name: 'twitter:card', content: 'summary_large_image' }, { name: 'twitter:image', content: image.url });
  if (image.alt !== undefined) tags.push({ name: 'twitter:image:alt', content: image.alt });
  return tags;
}

/** The `<meta>` tags as HTML for a `<head>`. */
export function renderMetaTags(tags: readonly MetaTag[]): string {
  return tags
    .map((t) => ('property' in t ? `<meta property="${escapeXml(t.property)}" content="${escapeXml(t.content)}">` : `<meta name="${escapeXml(t.name)}" content="${escapeXml(t.content)}">`))
    .join('');
}

/**
 * The og:image tags of a page: the option of the route gives the template and the props, and the
 * renderer gives the immutable hashed URL. A route without an option gives no tag. A path URL
 * (the renderer has no `baseUrl`) gets the origin.
 */
export async function ogTags(input: { option: OgOption; data: unknown; locale: string; origin: string | undefined; source: OgImageSource }): Promise<MetaTag[]> {
  const { option, source } = input;
  const format = option.format ?? 'png';
  let url = await source.url(option.template, option.props(input.data), { locale: input.locale, format });
  if (url.startsWith('/')) {
    if (input.origin === undefined) {
      throw new LaunchwrightError('seo.og.origin', 'The og:image URL is a path. Set config seo.baseUrl or renderer.baseUrl, or pass the request url.', {
        context: { template: option.template },
      });
    }
    url = `${input.origin}${url}`;
  }
  const { width, height } = source.template(option.template).size;
  return ogImageTags({ url, width, height, format, alt: option.alt?.(input.data) });
}
