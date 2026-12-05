import { LaunchwrightError, type z } from '@launchwrighthq/kernel';
import { MAX_FPS, type MotionFormat } from '../drivers/motion/contract.mts';

/** A child of an element: an element, text, or nothing. */
export type RenderChild = RenderNode | string | number | null | undefined | false;

/**
 * An element for satori, in the object form of a JSX element: `{ type: 'div', props: { style, children } }`.
 * No React runtime is needed. `h()` builds one.
 */
export interface RenderNode {
  type: string;
  props: {
    style?: Record<string, string | number>;
    children?: RenderChild | RenderChild[];
    [prop: string]: unknown;
  };
}

/** Builds an element: `h('div', { style: { display: 'flex' } }, 'Hello')`. */
export function h(type: string, props: Omit<RenderNode['props'], 'children'> | null = null, ...children: RenderChild[]): RenderNode {
  const kids = children.filter((c) => c !== null && c !== undefined && c !== false);
  return { type, props: { ...props, ...(kids.length === 0 ? {} : { children: kids.length === 1 ? kids[0] : kids }) } };
}

export interface Size {
  width: number;
  height: number;
}

/** The sizes of common images: og 1200x630, Telegram photo 1280x720, share card 1600x1200. */
export const PRESETS = {
  og: { width: 1200, height: 630 },
  telegramPhoto: { width: 1280, height: 720 },
  shareCard: { width: 1600, height: 1200 },
} as const satisfies Record<string, Size>;
export type PresetName = keyof typeof PRESETS;

/** The still image formats. `svg` gives the SVG text without a raster step. */
export const IMAGE_FORMATS = ['png', 'jpeg', 'webp', 'svg'] as const;
export type ImageFormat = (typeof IMAGE_FORMATS)[number];
export type RenderFormat = ImageFormat | MotionFormat;

/** The content type of each format. */
export const CONTENT_TYPES: Readonly<Record<RenderFormat, string>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  gif: 'image/gif',
};

/** The file extension of each format. */
export const EXTENSIONS: Readonly<Record<RenderFormat, string>> = {
  png: 'png',
  jpeg: 'jpg',
  webp: 'webp',
  svg: 'svg',
  mp4: 'mp4',
  webm: 'webm',
  gif: 'gif',
};

/** What `render` gets besides the props. */
export interface TemplateContext {
  readonly locale: string;
  readonly width: number;
  readonly height: number;
  /** The CSS `font-family` value of the locale: the registered families in fallback order. */
  readonly fontFamily: string;
  /** The element builder. */
  readonly h: typeof h;
  /**
   * Lays out an element tree at a width with the fonts of the locale and gives the height that
   * satori computes. A template uses it to fit long text: shrink the type, then clamp.
   */
  readonly measure: (node: RenderNode, width: number) => Promise<Size>;
  /** The frame of a motion render. Undefined for a still image. `t` goes from 0 to 1. */
  readonly frame?: { index: number; count: number; t: number };
}

export interface TemplateDef<P> {
  /** Lower case words joined by dots, for example `og.article`. It is a URL segment and a storage key segment. */
  id: string;
  /** Change it when the drawing changes, so the cache and the URLs change. Default `1`. */
  version?: string | number;
  size: Size | PresetName;
  /** Validates the props. The output of the schema is what `render` gets and what the cache key hashes. */
  schema: z.ZodType<P>;
  /** An element tree for satori, or an SVG document. */
  render(props: P, ctx: TemplateContext): RenderNode | string | Promise<RenderNode | string>;
  /** A motion template: the frame rate and the frame count. `render` gets `ctx.frame`. */
  motion?: { fps: number; frames: number };
  /** The largest output in bytes. A larger output throws `renderer.output.too_large`. */
  maxBytes?: number;
  /** A CSS colour under the image. JPEG has no transparency, so it gets white when this is absent. */
  background?: string;
}

/** A checked template definition. */
export interface Template<P = unknown> {
  readonly id: string;
  readonly version: string;
  readonly size: Size;
  readonly schema: z.ZodType<P>;
  render(props: P, ctx: TemplateContext): RenderNode | string | Promise<RenderNode | string>;
  readonly motion?: { fps: number; frames: number };
  readonly maxBytes?: number;
  readonly background?: string;
}

/** The pattern of a template id. */
export const TEMPLATE_ID = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/;
const VERSION = /^[A-Za-z0-9._-]{1,32}$/;

function invalid(id: string, message: string): LaunchwrightError {
  return new LaunchwrightError('renderer.template.invalid', `Template "${id}": ${message}`, { context: { template: id } });
}

/**
 * Checks and freezes a template: the id pattern, the version, the size (preset name or 1 to 4096
 * pixels a side) and the motion settings. Throws `renderer.template.invalid`.
 */
export function defineTemplate<P>(def: TemplateDef<P>): Template<P> {
  if (!TEMPLATE_ID.test(def.id) || def.id.length > 64) {
    throw invalid(def.id, 'the id must be lower case words joined by dots, 64 characters at most, for example og.article');
  }
  const version = String(def.version ?? '1');
  if (!VERSION.test(version)) throw invalid(def.id, `version "${version}" must be 1 to 32 letters, digits, dots, dashes or underscores`);
  const size = typeof def.size === 'string' ? PRESETS[def.size] : def.size;
  if (size === undefined) throw invalid(def.id, `size "${String(def.size)}" is not a preset. Use ${Object.keys(PRESETS).join(', ')} or { width, height }.`);
  for (const side of [size.width, size.height]) {
    if (!Number.isInteger(side) || side < 1 || side > 4096) throw invalid(def.id, 'width and height must be integers from 1 to 4096');
  }
  if (def.motion !== undefined) {
    const { fps, frames } = def.motion;
    if (!Number.isInteger(fps) || fps < 1 || fps > MAX_FPS) throw invalid(def.id, `motion.fps must be an integer from 1 to ${MAX_FPS}`);
    if (!Number.isInteger(frames) || frames < 1) throw invalid(def.id, 'motion.frames must be an integer of 1 or more');
  }
  if (def.maxBytes !== undefined && (!Number.isInteger(def.maxBytes) || def.maxBytes < 1)) throw invalid(def.id, 'maxBytes must be a positive integer');
  return Object.freeze({
    id: def.id,
    version,
    size: { width: size.width, height: size.height },
    schema: def.schema,
    render: def.render,
    ...(def.motion !== undefined ? { motion: { ...def.motion } } : {}),
    ...(def.maxBytes !== undefined ? { maxBytes: def.maxBytes } : {}),
    ...(def.background !== undefined ? { background: def.background } : {}),
  });
}
