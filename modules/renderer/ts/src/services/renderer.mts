import type { Readable } from 'node:stream';
import { CACHE, type CacheManager } from '@launchwrighthq/cache';
import { type Container, LaunchwrightError, type Logger, LOGGER, messageOf, safeEqual } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { QUEUE } from '@launchwrighthq/queue';
import { readAll, readText, STORAGE, storageKey, type StorageDriver } from '@launchwrighthq/storage';
import type { RendererConfig } from '../config.mts';
import { MOTION_FORMATS, type MotionFormat } from '../drivers/motion/contract.mts';
import { renderJob } from '../jobs/render.job.mts';
import { FILE_ID_CACHE, MOTION, RASTER } from '../tokens.mts';
import { encodeStill } from './encode.mts';
import { FontRegistry } from './fonts.mts';
import { canonicalJson, HASH_PATTERN, hmacSha256, imageHash } from './hash.mts';
import { pngSize } from './png.mts';
import { svgOf, svgSize } from './satori.mts';
import { CONTENT_TYPES, EXTENSIONS, h, type RenderFormat, type RenderNode, type Size, type Template, type TemplateContext } from './template.mts';

export interface RenderOptions {
  /** Default: config `renderer.defaultLocale`. */
  locale?: string;
  /** Default `png`. */
  format?: RenderFormat;
  signal?: AbortSignal;
}

export interface RenderResult {
  bytes: Uint8Array;
  contentType: string;
  format: RenderFormat;
  /** The cache key of the image (`imageHash`). */
  hash: string;
  template: string;
  version: string;
}

export interface StoredImage {
  /** The storage key of the image. */
  key: string;
  hash: string;
  contentType: string;
  format: RenderFormat;
  template: string;
  /** The bytes, when this call rendered the image. */
  bytes?: Uint8Array;
}

/** A props record of `url()`, kept in storage under its hash. */
export interface PropsRecord {
  /** The template id. */
  t: string;
  /** The template version at `url()` time. */
  v: string;
  /** The locale. */
  l: string;
  /** The props after the schema. */
  p: unknown;
}

/** A card for Telegram: a known `file_id`, or the stored image to send once. */
export type TelegramCard =
  | { hash: string; fileId: string }
  | { hash: string; fileId?: undefined; key: string; contentType: string; bytes: Uint8Array };

/** The URL formats of the og route: an extension and its format. */
export const URL_FORMATS: Readonly<Record<string, 'png' | 'jpeg' | 'webp'>> = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp' };

function invalidProps(template: string, issues: Array<{ path: PropertyKey[]; message: string }>): LaunchwrightError {
  const list = issues.slice(0, 10).map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));
  return new LaunchwrightError('renderer.props.invalid', `The props of template "${template}" are not valid: ${list.map((i) => `${i.path || '(root)'} ${i.message}`).join('; ')}`, {
    context: { template, issues: list },
  });
}

/**
 * The renderer service, bound as `RENDERER`. It keeps the template registry and the font
 * registry, renders a template to bytes, keeps each image in `storage` under its content hash,
 * signs the og URLs, and dispatches the `renderer.render` job.
 */
export class RendererService {
  readonly fonts = new FontRegistry();
  private readonly templates = new Map<string, Template<any>>();
  private readonly inflight = new Map<string, Promise<StoredImage>>();

  constructor(
    readonly config: RendererConfig,
    private readonly container: Container,
  ) {}

  private get log(): Logger | undefined {
    return this.container.has(LOGGER) ? this.container.get(LOGGER) : undefined;
  }

  private get cache(): CacheManager {
    return this.container.get(CACHE);
  }

  private get storage(): StorageDriver {
    return this.container.get(STORAGE).driver(this.config.storageDriver);
  }

  /** Adds templates. A second template with the id of another throws `renderer.template.duplicate`. */
  register(...templates: Template<any>[]): this {
    for (const t of templates) {
      const known = this.templates.get(t.id);
      if (known !== undefined && known !== t) {
        throw new LaunchwrightError('renderer.template.duplicate', `Two templates use id "${t.id}". Give each template its own id.`, { context: { template: t.id } });
      }
      this.templates.set(t.id, t);
    }
    return this;
  }

  has(id: string): boolean {
    return this.templates.has(id);
  }

  /** The template of an id. Throws `renderer.template.unknown`. */
  template(id: string): Template<any> {
    const t = this.templates.get(id);
    if (t === undefined) {
      throw new LaunchwrightError('renderer.template.unknown', `No renderer template "${id}"`, { context: { template: id } });
    }
    return t;
  }

  /** The props after the schema of the template. Throws `renderer.props.invalid` with the paths of the bad fields. */
  parseProps<P>(template: Template<P>, props: unknown): P {
    const r = template.schema.safeParse(props);
    if (!r.success) throw invalidProps(template.id, r.error.issues);
    return r.data;
  }

  private formatOf(template: Template<any>, format: RenderFormat): RenderFormat {
    if (!(format in CONTENT_TYPES)) {
      throw new LaunchwrightError('renderer.format.invalid', `Format "${format}" is not known`, { context: { template: template.id, format } });
    }
    const motion = (MOTION_FORMATS as readonly string[]).includes(format);
    if (motion && template.motion === undefined) {
      throw new LaunchwrightError('renderer.format.invalid', `Template "${template.id}" has no motion, so it cannot render ${format}`, {
        context: { template: template.id, format },
      });
    }
    return format;
  }

  /** The SVG of one frame (or of the still image). */
  private async svg<P>(template: Template<P>, props: P, locale: string, frame?: TemplateContext['frame']): Promise<string> {
    const ctx: TemplateContext = {
      locale,
      width: template.size.width,
      height: template.size.height,
      fontFamily: this.fonts.fontFamily(locale),
      h,
      measure: (node, width) => this.measure(node, width, locale),
      ...(frame !== undefined ? { frame } : {}),
    };
    let out: Awaited<ReturnType<Template<P>['render']>>;
    try {
      out = await template.render(props, ctx);
    } catch (cause) {
      if (cause instanceof LaunchwrightError) throw cause;
      throw new LaunchwrightError('renderer.template.failed', `Template "${template.id}" threw: ${messageOf(cause)}`, {
        cause,
        context: { template: template.id },
      });
    }
    if (typeof out === 'string') return out;
    return svgOf(out, { width: template.size.width, height: template.size.height, fonts: this.fonts.satoriFonts(locale) });
  }

  /** The size of an element tree that satori lays out at `width` with the fonts of `locale`. */
  async measure(node: RenderNode, width: number, locale: string = this.config.defaultLocale): Promise<Size> {
    return svgSize(await svgOf(node, { width, fonts: this.fonts.satoriFonts(locale) }));
  }

  /** One PNG of the template size. */
  private async png(template: Template<any>, svg: string, locale: string): Promise<Uint8Array> {
    const first = this.fonts.forLocale(locale)[0];
    const png = await this.container
      .get(RASTER)
      .driver()
      .rasterize(svg, {
        fontFiles: this.fonts.fontFiles(locale),
        ...(first !== undefined ? { defaultFontFamily: first.family } : {}),
        ...(template.background !== undefined ? { background: template.background } : {}),
      });
    const size = pngSize(png);
    if (size === null || size.width !== template.size.width || size.height !== template.size.height) {
      throw new LaunchwrightError(
        'renderer.size.mismatch',
        `Template "${template.id}" drew ${size ? `${size.width}x${size.height}` : 'no PNG'}, but its size is ${template.size.width}x${template.size.height}`,
        { context: { template: template.id } },
      );
    }
    return png;
  }

  /**
   * Renders a template to bytes, without storage. Validates the props first.
   * Errors: `renderer.template.unknown`, `renderer.props.invalid`, `renderer.format.invalid`,
   * `renderer.template.failed`, `renderer.size.mismatch`, `renderer.output.too_large`, and the
   * errors of the engines.
   */
  async render(id: string, props: unknown, opts: RenderOptions = {}): Promise<RenderResult> {
    const template = this.template(id);
    const format = this.formatOf(template, opts.format ?? 'png');
    const value = this.parseProps(template, props);
    const locale = opts.locale ?? this.config.defaultLocale;
    const bytes = await this.draw(template, value, locale, format, opts.signal);
    if (template.maxBytes !== undefined && bytes.length > template.maxBytes) {
      throw new LaunchwrightError('renderer.output.too_large', `Template "${id}" gave ${bytes.length} bytes as ${format}, above maxBytes ${template.maxBytes}`, {
        context: { template: id, format, bytes: bytes.length, maxBytes: template.maxBytes },
      });
    }
    return {
      bytes,
      contentType: CONTENT_TYPES[format],
      format,
      hash: imageHash({ template: id, version: template.version, props: value, locale, format }),
      template: id,
      version: template.version,
    };
  }

  private async draw(template: Template<any>, props: unknown, locale: string, format: RenderFormat, signal?: AbortSignal): Promise<Uint8Array> {
    if (format === 'svg') return new Uint8Array(Buffer.from(await this.svg(template, props, locale), 'utf8'));
    if (format === 'png' || format === 'jpeg' || format === 'webp') {
      const png = await this.png(template, await this.svg(template, props, locale), locale);
      return encodeStill(png, format, { jpegQuality: this.config.quality.jpeg, webpQuality: this.config.quality.webp, background: template.background ?? this.config.background });
    }
    const motion = template.motion as { fps: number; frames: number };
    if (motion.frames > this.config.maxFrames) {
      throw new LaunchwrightError('renderer.motion.frames', `Template "${template.id}" has ${motion.frames} frames, above config renderer.maxFrames ${this.config.maxFrames}`, {
        context: { template: template.id },
      });
    }
    const frames: Uint8Array[] = [];
    for (let index = 0; index < motion.frames; index++) {
      signal?.throwIfAborted();
      const t = motion.frames === 1 ? 0 : index / (motion.frames - 1);
      frames.push(await this.png(template, await this.svg(template, props, locale, { index, count: motion.frames, t }), locale));
    }
    return this.container
      .get(MOTION)
      .driver()
      .encode({ frames, fps: motion.fps, format: format as MotionFormat, ...(signal ? { signal } : {}) });
  }

  /** The storage key of an image: config `renderer.keys.image` with the template id and `<hash>.<ext>`. */
  imageKey(id: string, hash: string, format: RenderFormat): string {
    return storageKey(this.config.keys.image, { module: id, id: `${hash}.${EXTENSIONS[format]}` });
  }

  /**
   * Renders a template into `storage` once per content hash and gives the storage key. A key that
   * `cache` or `storage` already holds is not rendered again. Concurrent calls for one image in one
   * process share one render.
   */
  async renderToStorage(id: string, props: unknown, opts: RenderOptions = {}): Promise<StoredImage> {
    const template = this.template(id);
    const format = this.formatOf(template, opts.format ?? 'png');
    const value = this.parseProps(template, props);
    const locale = opts.locale ?? this.config.defaultLocale;
    const hash = imageHash({ template: id, version: template.version, props: value, locale, format });
    const key = this.imageKey(id, hash, format);
    const base = { key, hash, contentType: CONTENT_TYPES[format], format, template: id };
    const memo = `renderer:image:${key}`;
    if ((await this.cache.get<boolean>(memo)) === true) return base;
    const running = this.inflight.get(key);
    if (running !== undefined) return running;
    const work = (async (): Promise<StoredImage> => {
      if ((await this.storage.head(key)) !== null) {
        await this.cache.set(memo, true, this.config.memoTtlMs);
        return base;
      }
      const r = await this.render(id, value, { locale, format, ...(opts.signal ? { signal: opts.signal } : {}) });
      await this.storage.put(key, r.bytes, { contentType: r.contentType, cacheControl: this.config.cacheControl });
      await this.cache.set(memo, true, this.config.memoTtlMs);
      this.log?.info('renderer.image.stored', { template: id, format, key, bytes: r.bytes.length });
      return { ...base, bytes: r.bytes };
    })();
    this.inflight.set(key, work);
    try {
      return await work;
    } finally {
      this.inflight.delete(key);
    }
  }

  /**
   * The image as a body: the bytes after a render, or a stream from `storage`. When the memo says
   * the object exists but storage lost it, the image is rendered again.
   */
  async open(id: string, props: unknown, opts: RenderOptions = {}): Promise<StoredImage & { body: Uint8Array | Readable }> {
    const stored = await this.renderToStorage(id, props, opts);
    if (stored.bytes !== undefined) return { ...stored, body: stored.bytes };
    const stream = await this.storage.get(stored.key);
    if (stream !== null) return { ...stored, body: stream };
    await this.cache.del(`renderer:image:${stored.key}`);
    const again = await this.renderToStorage(id, props, opts);
    const body = again.bytes ?? (await this.storage.get(again.key));
    if (body === null) {
      throw new LaunchwrightError('renderer.storage.missing', `Storage lost image ${again.key} after it was stored`, { context: { key: again.key } });
    }
    return { ...again, body };
  }

  private propsHash(record: PropsRecord): string {
    const text = canonicalJson(record);
    return this.config.signingKey === undefined ? sha256(text) : hmacSha256(this.config.signingKey, text);
  }

  private propsKey(id: string, hash: string): string {
    return storageKey(this.config.keys.props, { module: id, id: `${hash}.json` });
  }

  /**
   * The og URL of a template and its props: `<baseUrl><routePrefix>/<template>/<hash>.<ext>`.
   * The hash covers the template id, its version, the locale and the props, signed with
   * `renderer.signingKey` when it is set. The props are stored under the hash, so the og route
   * renders only props that `url()` stored: a crawler cannot ask for other props.
   */
  async url(id: string, props: unknown, opts: { locale?: string; format?: 'png' | 'jpeg' | 'webp' } = {}): Promise<string> {
    const template = this.template(id);
    const value = this.parseProps(template, props);
    const record: PropsRecord = { t: id, v: template.version, l: opts.locale ?? this.config.defaultLocale, p: value };
    const hash = this.propsHash(record);
    const memo = `renderer:props:${hash}`;
    if ((await this.cache.get(memo)) === undefined) {
      const key = this.propsKey(id, hash);
      if ((await this.storage.head(key)) === null) {
        await this.storage.put(key, canonicalJson(record), { contentType: 'application/json' });
      }
      await this.cache.set(memo, record, this.config.memoTtlMs);
    }
    const ext = EXTENSIONS[opts.format ?? 'png'];
    return `${this.config.baseUrl?.replace(/\/+$/, '') ?? ''}${this.config.routePrefix}/${id}/${hash}.${ext}`;
  }

  /**
   * The props record of an og hash, or null when the hash is not one that `url()` stored for this
   * template, or when the stored record does not hash to it.
   */
  async resolve(id: string, hash: string): Promise<PropsRecord | null> {
    if (!HASH_PATTERN.test(hash) || !this.has(id)) return null;
    const memo = `renderer:props:${hash}`;
    let record = await this.cache.get<PropsRecord>(memo);
    if (record === undefined) {
      const text = await readText(await this.storage.get(this.propsKey(id, hash)));
      if (text === null) return null;
      try {
        record = JSON.parse(text) as PropsRecord;
      } catch (cause) {
        // Corrupt stored props are a miss: the caller renders the template again.
        if (!(cause instanceof SyntaxError)) throw cause;
        this.log?.warn('renderer.props.corrupt', { template: id, hash, error: cause.message });
        return null;
      }
    }
    if (typeof record !== 'object' || record === null || record.t !== id || typeof record.v !== 'string' || typeof record.l !== 'string') return null;
    if (!safeEqual(this.propsHash(record), hash)) return null;
    await this.cache.set(memo, record, this.config.memoTtlMs);
    return record;
  }

  /**
   * A card for a Telegram chat. When `FILE_ID_CACHE` knows a `file_id` for the image and the
   * scope (the bot), it gives that, so the photo is not uploaded again. Otherwise it gives the
   * stored image; after the send, call `saveFileId(card.hash, scope, fileId)`.
   */
  async telegramCard(id: string, props: unknown, opts: RenderOptions & { scope: string }): Promise<TelegramCard> {
    const template = this.template(id);
    const format = this.formatOf(template, opts.format ?? 'png');
    const locale = opts.locale ?? this.config.defaultLocale;
    const hash = imageHash({ template: id, version: template.version, props: this.parseProps(template, props), locale, format });
    const fileIds = this.container.get(FILE_ID_CACHE);
    const fileId = await fileIds.get(hash, opts.scope);
    if (fileId !== undefined) return { hash, fileId };
    const img = await this.open(id, props, { ...opts, locale, format });
    const bytes = img.body instanceof Uint8Array ? img.body : new Uint8Array(await readAll(img.body));
    return { hash, key: img.key, contentType: img.contentType, bytes };
  }

  /** Keeps the Telegram `file_id` of an image hash for a scope. */
  async saveFileId(hash: string, scope: string, fileId: string): Promise<void> {
    await this.container.get(FILE_ID_CACHE).set(hash, scope, fileId);
  }

  /**
   * Dispatches the `renderer.render` job and gives the storage key that the job writes. The props
   * are checked now, so a bad payload fails here and not in the worker. Needs the `queue` module.
   */
  async enqueue(id: string, props: unknown, opts: { locale?: string; format?: RenderFormat; tenantId?: string } = {}): Promise<{ jobId: string; key: string; hash: string }> {
    const template = this.template(id);
    const format = this.formatOf(template, opts.format ?? 'png');
    const value = this.parseProps(template, props);
    const locale = opts.locale ?? this.config.defaultLocale;
    if (!this.container.has(QUEUE)) {
      throw new LaunchwrightError('renderer.queue.missing', 'renderer.enqueue() needs the queue module. Add queueProvider to the app.');
    }
    const hash = imageHash({ template: id, version: template.version, props: value, locale, format });
    const jobId = await this.container
      .get(QUEUE)
      .dispatch(renderJob, { template: id, props: value, locale, format }, opts.tenantId !== undefined ? { tenantId: opts.tenantId } : {});
    return { jobId, key: this.imageKey(id, hash, format), hash };
  }
}
