// The parts that every og template shares: the frame on the brand colours, the logo slot, the type
// scale, text fitting (shrink, then clamp with an ellipsis), chips, icons and avatars. Every number
// is a 1200x630 pixel; `kit.px()` scales it to the template width, so a 1600x900 variant keeps
// the proportions.
import { z } from '@launchwrighthq/kernel';
import type { RenderChild, RenderNode, TemplateContext } from '../template.mts';
import { h } from '../template.mts';
import { DEFAULT_BRAND, type OgBrand, ogBrandSchema, type OgMode, type OgPalette, ogPalette } from './brand.mts';
import { cover, type OgImage, imageSize, svgDataUri } from './image.mts';

/** The languages that read right to left. */
const RTL = new Set(['ar', 'fa', 'he', 'iw', 'ur', 'ps', 'yi', 'dv', 'ckb', 'sd', 'ug']);

/** True when the locale reads right to left: `ar`, `fa`, `he` and the other RTL languages. */
export function isRtl(locale: string): boolean {
  return RTL.has(locale.toLowerCase().split(/[-_]/)[0] ?? '');
}

/** The languages whose script has no letter case and no word spaces: no letter spacing, other line breaks. */
const NO_TRACKING = new Set(['ar', 'fa', 'ur', 'ps', 'ckb', 'sd', 'ug', 'ja', 'zh', 'ko', 'th', 'he', 'hi', 'bn', 'ta', 'te', 'mr', 'ne']);

/** The props that every og template takes: the brand, the light or dark scheme and the site label. */
export const baseProps = {
  /** The brand: `brand.json` of the tenant, or the default brand. */
  brand: ogBrandSchema.default(DEFAULT_BRAND),
  /** The scheme of the card. */
  theme: z.enum(['light', 'dark']).default('light'),
  /** A short site label in the footer, for example `example.com`. */
  site: z.string().max(60).optional(),
};

/** A short line of text with a limit. */
export const line = (max: number) => z.string().trim().min(1).max(max);

export interface FitSpec {
  /** The width of the text box, in 1200-wide pixels. */
  width: number;
  /** The font sizes to try, largest first, in 1200-wide pixels. */
  sizes: readonly number[];
  maxLines: number;
  weight?: 400 | 700;
  lineHeight?: number;
  color?: string;
  /** More style for the text box. */
  style?: Record<string, string | number>;
}

export interface Kit {
  readonly ctx: TemplateContext;
  readonly brand: OgBrand;
  readonly palette: OgPalette;
  readonly rtl: boolean;
  /** The CSS font stack: the brand faces, then the faces of the locale. */
  readonly font: string;
  /** Scales a 1200-wide pixel value to the template width. */
  px(n: number): number;
  /** The outer margin. */
  readonly margin: number;
  /** A text box that fits: the largest size of `sizes` at which the text takes `maxLines` lines or fewer, else the last size clamped with an ellipsis. */
  fit(text: string, spec: FitSpec): Promise<RenderNode>;
  /** One line of text at a size, clamped with an ellipsis. */
  label(text: string, size: number, style?: Record<string, string | number>): RenderNode;
  /** A row that runs from the reading start: left to right, or right to left. */
  row(style: Record<string, string | number>, ...children: RenderChild[]): RenderNode;
  col(style: Record<string, string | number>, ...children: RenderChild[]): RenderNode;
  /** The brand logo for the scheme, or the mark and the name, or a monogram and the name. */
  logo(height?: number): RenderNode;
  /** A small rounded label. */
  chip(text: string, tone?: 'primary' | 'secondary' | 'tertiary' | 'error'): RenderNode;
  icon(name: IconName, size: number, color: string): RenderNode;
  /** A round avatar: the image, or the initials of the name on the primary container. */
  avatar(img: OgImage | undefined, name: string, size: number, ring?: boolean): RenderNode;
  cover: typeof cover;
  /** The card: the canvas, the brand glow, the header with the logo, the body and the footer. */
  frame(body: RenderChild, opts?: FrameOptions): RenderNode;
}

export interface FrameOptions {
  /** A short label at the end of the header, for example a section name. */
  eyebrow?: string;
  /** Replaces the footer with the site label. */
  footer?: RenderChild;
  padding?: number;
  /** A full-height panel at the reading end of the card, for example a cover image. `width` is in 1200-wide pixels. */
  aside?: { node: RenderNode; width: number };
}

export type IconName = 'calendar' | 'clock' | 'pin' | 'check' | 'verified' | 'up' | 'down' | 'flat' | 'quote' | 'user';

const ICONS: Record<IconName, string> = {
  calendar: 'M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2zM5 10v10h14V10z',
  clock: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm-1 5v6.2l5 3 1-1.7-4-2.4V7z',
  pin: 'M12 2a7 7 0 0 1 7 7c0 5.2-7 13-7 13S5 14.2 5 9a7 7 0 0 1 7-7zm0 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  verified:
    'M12 1.5l2.6 1.9 3.2-.1 1 3.1 2.6 1.9-1 3.1 1 3.1-2.6 1.9-1 3.1-3.2-.1L12 22.5l-2.6-1.9-3.2.1-1-3.1-2.6-1.9 1-3.1-1-3.1 2.6-1.9 1-3.1 3.2.1zM10.6 16.3l6.4-6.4-1.4-1.4-5 5-2.3-2.3-1.4 1.4z',
  up: 'M12 4l7 7h-4.5v9h-5v-9H5z',
  down: 'M12 20l-7-7h4.5V4h5v9H19z',
  flat: 'M4 10h16v4H4z',
  quote: 'M3 21v-7.5C3 8.4 5.6 5 10.5 3.5l1 2C8.6 6.7 7.5 8.6 7.5 11H11v10zm10.5 0v-7.5c0-5.1 2.6-8.5 7.5-10l1 2c-2.9 1.2-4 3.1-4 5.5h3.5v10z',
  user: 'M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0 2c-5 0-9 2.5-9 6v2h18v-2c0-3.5-4-6-9-6z',
};

/**
 * Text for a right-to-left line. Satori orders an RTL line word by word, and a word break falls on
 * each side of a colon, so `9:30` would draw as `30:9`. Between two digits the colon becomes
 * U+A789 (a letter that looks like a colon), which keeps the time one word.
 */
export function rtlText(text: string): string {
  return text.replace(/(\p{Nd}):(?=\p{Nd})/gu, '$1\uA789');
}

/** A `#rrggbb` colour as `rgba()` with an alpha. */
export function rgba(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** An icon as an SVG `data:` URI. */
export function iconUri(name: IconName, color: string): string {
  return svgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><path fill="${color}" fill-rule="evenodd" d="${ICONS[name]}"/></svg>`);
}

/** The initials of a name: the first letter of the first two words. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => w.length > 0);
  return words
    .slice(0, 2)
    .map((w) => [...w][0] ?? '')
    .join('')
    .toLocaleUpperCase();
}

type Style = Record<string, string | number>;

/** The values of one render that each part of the kit reads. */
interface KitBase {
  readonly ctx: TemplateContext;
  readonly brand: OgBrand;
  readonly palette: OgPalette;
  readonly theme: OgMode;
  readonly site: string | undefined;
  readonly rtl: boolean;
  readonly direction: 'rtl' | 'ltr';
  /** False for a script with no letter case: no letter spacing. */
  readonly tracking: boolean;
  readonly font: string;
  readonly margin: number;
  px(n: number): number;
  textStyle(size: number, weight: number, lineHeight: number): Style;
  /** The text as the line draws it: `rtlText` for a right-to-left locale. */
  say(text: string): string;
  label(text: string, size: number, style?: Style): RenderNode;
  row(style: Style, ...children: RenderChild[]): RenderNode;
  col(style: Style, ...children: RenderChild[]): RenderNode;
}

function kitBase(props: { brand: OgBrand; theme: OgMode; site?: string | undefined }, ctx: TemplateContext): KitBase {
  const brand = props.brand;
  const rtl = isRtl(ctx.locale);
  const lang = ctx.locale.toLowerCase().split(/[-_]/)[0] ?? '';
  const tracking = !NO_TRACKING.has(lang);
  const font = [...(brand.fonts ?? []).map((f) => `'${f.family.replaceAll("'", '')}'`), ctx.fontFamily].join(', ');
  const k = ctx.width / 1200;
  const px = (n: number): number => Math.round(n * k * 100) / 100;
  const direction = rtl ? 'rtl' : 'ltr';
  const textStyle = (size: number, weight: number, lineHeight: number): Style => ({
    fontSize: px(size),
    fontWeight: weight,
    lineHeight,
    fontFamily: font,
    direction,
    textAlign: rtl ? 'right' : 'left',
    ...(tracking && size >= 40 ? { letterSpacing: px(-size * 0.015) } : {}),
  });
  const say = (text: string): string => (rtl ? rtlText(text) : text);
  return {
    ctx,
    brand,
    palette: ogPalette(brand, props.theme),
    theme: props.theme,
    site: props.site,
    rtl,
    direction,
    tracking,
    font,
    margin: px(64),
    px,
    textStyle,
    say,
    label: (text, size, style = {}) => h('div', { style: { display: 'block', ...textStyle(size, 400, 1.3), lineClamp: '1 "…"', ...style } }, say(text)),
    row: (style, ...children) => h('div', { style: { display: 'flex', flexDirection: 'row', direction, ...style } }, ...children),
    col: (style, ...children) => h('div', { style: { display: 'flex', flexDirection: 'column', direction, ...style } }, ...children),
  };
}

async function fitText(b: KitBase, raw: string, spec: FitSpec): Promise<RenderNode> {
  const text = b.say(raw);
  const weight = spec.weight ?? 700;
  const lh = spec.lineHeight ?? 1.15;
  const width = b.px(spec.width);
  const box = (size: number, clamp: boolean): RenderNode =>
    h(
      'div',
      {
        style: {
          display: 'block',
          width,
          ...b.textStyle(size, weight, lh),
          ...(spec.color !== undefined ? { color: spec.color } : {}),
          ...(clamp ? { lineClamp: `${spec.maxLines} "…"` } : {}),
          ...spec.style,
        },
      },
      text,
    );
  for (const size of spec.sizes) {
    const { height } = await b.ctx.measure(box(size, false), width);
    const lines = Math.round(height / (b.px(size) * lh));
    if (lines <= spec.maxLines) return box(size, false);
  }
  return box(spec.sizes[spec.sizes.length - 1] ?? 32, true);
}

function iconNode(name: IconName, size: number, color: string): RenderNode {
  return h('img', { src: iconUri(name, color), width: size, height: size, style: { width: size, height: size, flexShrink: 0 } });
}

function monogram(b: KitBase, size: number): RenderNode {
  return h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: size * 0.28,
        background: b.palette.primary,
        color: b.palette.onPrimary,
        fontSize: size * 0.56,
        fontWeight: 700,
        fontFamily: b.font,
        lineHeight: 1,
      },
    },
    initials(b.brand.name).slice(0, 1),
  );
}

function logoNode(b: KitBase, height = 44): RenderNode {
  const { brand, palette, px } = b;
  const hgt = px(height);
  const art = b.theme === 'dark' ? (brand.logo?.dark ?? brand.logo?.light) : (brand.logo?.light ?? brand.logo?.dark);
  if (art !== undefined) {
    const size = imageSize('image/svg+xml', Buffer.from(art, 'utf8')) ?? { width: hgt * 4, height: hgt };
    const width = Math.min(px(320), Math.round((size.width / size.height) * hgt));
    return h('img', { src: svgDataUri(art), width, height: hgt, style: { width, height: hgt, objectFit: 'contain' } });
  }
  const mark = brand.logo?.mark;
  const symbol = mark !== undefined ? h('img', { src: svgDataUri(mark), width: hgt, height: hgt, style: { width: hgt, height: hgt } }) : monogram(b, hgt);
  return b.row(
    { alignItems: 'center', gap: px(14) },
    symbol,
    h('div', { style: { display: 'flex', fontSize: hgt * 0.62, fontWeight: 700, fontFamily: b.font, color: palette.text, lineHeight: 1, letterSpacing: b.tracking ? -hgt * 0.01 : 0 } }, brand.name),
  );
}

function chipNode(b: KitBase, text: string, tone: 'primary' | 'secondary' | 'tertiary' | 'error' = 'secondary'): RenderNode {
  const { palette, px } = b;
  const colors = {
    primary: [palette.primary, palette.onPrimary],
    secondary: [palette.secondaryContainer, palette.onSecondaryContainer],
    tertiary: [palette.tertiaryContainer, palette.onTertiaryContainer],
    error: [palette.errorContainer, palette.onErrorContainer],
  }[tone];
  return h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        padding: `${px(8)}px ${px(18)}px`,
        borderRadius: px(999),
        background: colors[0] as string,
        color: colors[1] as string,
        fontSize: px(22),
        fontWeight: 700,
        fontFamily: b.font,
        lineHeight: 1.2,
        direction: b.direction,
        ...(b.tracking ? { letterSpacing: px(0.4) } : {}),
      },
    },
    b.say(text),
  );
}

function avatarNode(b: KitBase, img: OgImage | undefined, name: string, size: number, ring = false): RenderNode {
  const { palette } = b;
  const ringWidth = ring ? Math.max(3, Math.round(size * 0.035)) : 0;
  const inner = size - ringWidth * 4;
  const face =
    img !== undefined
      ? cover(img, { width: inner, height: inner }, { borderRadius: inner / 2 })
      : h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: inner,
              height: inner,
              borderRadius: inner / 2,
              background: palette.primaryContainer,
              color: palette.onPrimaryContainer,
              fontSize: inner * 0.4,
              fontWeight: 700,
              fontFamily: b.font,
              lineHeight: 1,
            },
          },
          initials(name) || '?',
        );
  if (!ring) return face;
  return h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: size / 2,
        background: `linear-gradient(135deg, ${palette.primary}, ${palette.tertiary})`,
        flexShrink: 0,
      },
    },
    h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', width: size - ringWidth * 2, height: size - ringWidth * 2, borderRadius: size / 2, background: palette.bg } }, face),
  );
}

/** The site label of the footer, or null without a site. */
function siteFooter(b: KitBase): RenderChild {
  const { palette, px } = b;
  if (b.site === undefined) return null;
  return b.row(
    { alignItems: 'center', gap: px(12) },
    h('div', { style: { display: 'flex', width: px(10), height: px(10), borderRadius: px(5), background: palette.primary } }),
    h('div', { style: { display: 'flex', fontSize: px(24), fontFamily: b.font, color: palette.muted, lineHeight: 1.2, direction: 'ltr' } }, b.site),
  );
}

/** The two brand glows and the accent bar at the bottom edge of the card. */
function backdrop(b: KitBase): RenderNode[] {
  const { palette, px, rtl } = b;
  const glow = px(760);
  return [
    h('div', {
      style: {
        display: 'flex',
        position: 'absolute',
        top: -glow * 0.45,
        ...(rtl ? { left: -glow * 0.38 } : { right: -glow * 0.38 }),
        width: glow,
        height: glow,
        background: `radial-gradient(circle at 50% 50%, ${rgba(palette.primaryContainer, 1)} 0%, ${rgba(palette.primaryContainer, 0.55)} 30%, ${rgba(palette.primaryContainer, 0)} 70%)`,
      },
    }),
    h('div', {
      style: {
        display: 'flex',
        position: 'absolute',
        bottom: -glow * 0.62,
        ...(rtl ? { right: -glow * 0.3 } : { left: -glow * 0.3 }),
        width: glow,
        height: glow,
        background: `radial-gradient(circle at 50% 50%, ${rgba(palette.tertiaryContainer, 0.7)} 0%, ${rgba(palette.tertiaryContainer, 0)} 70%)`,
      },
    }),
    h('div', {
      style: { display: 'flex', position: 'absolute', left: 0, right: 0, bottom: 0, height: px(10), background: `linear-gradient(90deg, ${palette.primary}, ${palette.tertiary})` },
    }),
  ];
}

function frameNode(b: KitBase, body: RenderChild, opts: FrameOptions = {}): RenderNode {
  const { palette, px, direction } = b;
  const pad = opts.padding ?? b.margin;
  const footer = opts.footer ?? siteFooter(b);
  return h(
    'div',
    {
      style: {
        display: 'flex',
        position: 'relative',
        flexDirection: 'row',
        width: '100%',
        height: '100%',
        background: palette.bg,
        color: palette.text,
        fontFamily: b.font,
        direction,
        overflow: 'hidden',
      },
    },
    ...backdrop(b),
    h(
      'div',
      { style: { display: 'flex', position: 'relative', flexDirection: 'column', flexGrow: 1, flexShrink: 1, padding: pad, paddingBottom: pad + px(10), direction } },
      b.row(
        { alignItems: 'center', justifyContent: 'space-between', height: px(48), flexShrink: 0 },
        logoNode(b),
        opts.eyebrow === undefined ? null : b.label(opts.eyebrow, 22, { color: palette.muted, maxWidth: px(520), fontWeight: 700 }),
      ),
      h('div', { style: { display: 'flex', flexDirection: 'column', flexGrow: 1, justifyContent: 'center', paddingTop: px(20), paddingBottom: px(20), direction } }, body),
      footer === null ? null : b.row({ alignItems: 'center', justifyContent: 'space-between', flexShrink: 0, height: px(32) }, footer),
    ),
    opts.aside === undefined
      ? null
      : h('div', { style: { display: 'flex', position: 'relative', width: px(opts.aside.width), height: '100%', flexShrink: 0 } }, opts.aside.node),
  );
}

/** The kit of one render: the brand palette, the direction and the scaled type. */
export function kit(props: { brand: OgBrand; theme: OgMode; site?: string | undefined }, ctx: TemplateContext): Kit {
  const b = kitBase(props, ctx);
  return {
    ctx,
    brand: b.brand,
    palette: b.palette,
    rtl: b.rtl,
    font: b.font,
    px: b.px,
    margin: b.margin,
    fit: (text, spec) => fitText(b, text, spec),
    label: b.label,
    row: b.row,
    col: b.col,
    logo: (height) => logoNode(b, height),
    chip: (text, tone) => chipNode(b, text, tone),
    icon: iconNode,
    avatar: (img, name, size, ring) => avatarNode(b, img, name, size, ring),
    cover,
    frame: (body, opts) => frameNode(b, body, opts),
  };
}
