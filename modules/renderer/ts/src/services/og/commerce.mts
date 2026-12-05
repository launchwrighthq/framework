// The commerce templates: `og.product` and `og.pricing`.
import { z } from '@launchwrighthq/kernel';
import { h, type RenderNode } from '../template.mts';
import { ogTemplate } from './define.mts';
import { CONTENT } from './editorial.mts';
import { ogImageSchema, svgDataUri } from './image.mts';
import { baseProps, type Kit, kit, line } from './layout.mts';

const STAR = 'M12 1.8l3.1 6.6 7.2.8-5.4 4.9 1.5 7.1L12 17.6l-6.4 3.6 1.5-7.1-5.4-4.9 7.2-.8z';

/** Five stars filled to `value` (0 to 5), from the reading start. */
export function stars(k: Kit, value: number, size: number): RenderNode {
  const gap = 4;
  const width = 5 * 24 + 4 * gap;
  const full = Math.floor(value);
  const edge = Math.min(width, full * (24 + gap) + (value - full) * 24);
  const x = (k.rtl ? width - edge : 0).toFixed(2);
  const paths = [0, 1, 2, 3, 4].map((i) => `<path transform="translate(${i * (24 + gap)} 0)" d="${STAR}"/>`).join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="24" viewBox="0 0 ${width} 24">` +
    `<defs><clipPath id="c"><rect x="${x}" y="0" width="${edge.toFixed(2)}" height="24"/></clipPath></defs>` +
    `<g fill="${k.palette.line}">${paths}</g><g fill="${k.palette.primary}" clip-path="url(#c)">${paths}</g></svg>`;
  const w = Math.round((size * width) / 24);
  return h('img', { src: svgDataUri(svg), width: w, height: size, style: { width: w, height: size, flexShrink: 0 } });
}

/** `og.product`: name, price, image and rating. */
export const ogProduct = ogTemplate(
  'og.product',
  {
    ...baseProps,
    name: line(90),
    price: line(24),
    /** The price before a discount. It is drawn struck through. */
    compareAt: line(24).optional(),
    description: line(160).optional(),
    image: ogImageSchema.optional(),
    rating: z.object({ value: z.number().min(0).max(5), label: line(40).optional() }).optional(),
    badge: line(28).optional(),
  },
  async (p, ctx) => {
    const k = kit(p, ctx);
    const aside = 500;
    const width = p.image === undefined ? 1000 : 1200 - aside - 128;
    const name = await k.fit(p.name, { width, sizes: [62, 56, 50, 44, 38], maxLines: 3, lineHeight: 1.1 });
    const description = p.description === undefined ? null : await k.fit(p.description, { width, sizes: [26, 23], maxLines: 2, weight: 400, lineHeight: 1.35, color: k.palette.muted });
    const rating =
      p.rating === undefined
        ? null
        : k.row({ alignItems: 'center', gap: k.px(14) }, stars(k, p.rating.value, k.px(30)), p.rating.label === undefined ? null : k.label(p.rating.label, 23, { color: k.palette.muted })),
    price = k.row(
      { alignItems: 'flex-end', gap: k.px(18), marginTop: k.px(6) },
      h('div', { style: { display: 'flex', fontSize: k.px(64), fontWeight: 700, lineHeight: 1, color: k.palette.primary, fontFamily: k.font } }, p.price),
      p.compareAt === undefined
        ? null
        : h('div', { style: { display: 'flex', fontSize: k.px(30), lineHeight: 1.2, color: k.palette.muted, textDecoration: 'line-through', fontFamily: k.font, paddingBottom: k.px(2) } }, p.compareAt),
    );
    const text = k.col({ gap: k.px(20), width: k.px(width) }, p.badge === undefined ? null : k.row({}, k.chip(p.badge, 'tertiary')), name, description, rating, price);
    if (p.image === undefined) return k.frame(text);
    return k.frame(text, { aside: { width: aside, node: k.cover(p.image, { width: k.px(aside), height: ctx.height }) } });
  },
  { wide: true },
);

const plan = z.object({
  name: line(32),
  price: line(20),
  /** For example `/month`. */
  period: line(20).optional(),
  features: z.array(line(48)).max(3).default([]),
  /** A label on top of the card, for example `Most popular`. */
  badge: line(24).optional(),
  /** Draws the card in the primary colour. */
  highlight: z.boolean().default(false),
});

/** `og.pricing`: plan names and prices, one to four plans. */
export const ogPricing = ogTemplate(
  'og.pricing',
  { ...baseProps, title: line(80).optional(), plans: z.array(plan).min(1).max(4) },
  async (p, ctx) => {
    const k = kit(p, ctx);
    const gap = 20;
    const n = p.plans.length;
    // The frame padding is 52 here, so the content box is 1096 wide. A card has 24 of padding and a 2 border a side.
    const cardWidth = (CONTENT + 24 - gap * (n - 1)) / n;
    const inner = cardWidth - 52;
    const title = p.title === undefined ? null : await k.fit(p.title, { width: CONTENT, sizes: [46, 40, 35], maxLines: 1, lineHeight: 1.15 });
    const cards = await Promise.all(
      p.plans.map(async (pl) => {
        const on = pl.highlight;
        const fg = on ? k.palette.onPrimary : k.palette.text;
        const sub = on ? k.palette.onPrimary : k.palette.muted;
        const priceWidth = pl.period === undefined ? inner : inner * 0.64;
        const price = await k.fit(pl.price, { width: priceWidth, sizes: n >= 4 ? [44, 38, 32, 28] : [54, 48, 42, 36, 30], maxLines: 1, lineHeight: 1.05, color: fg, style: { width: 'auto', maxWidth: k.px(priceWidth) } });
        return k.col(
          {
            flexGrow: 1,
            flexBasis: 0,
            padding: k.px(24),
            gap: k.px(12),
            borderRadius: k.px(28),
            background: on ? `linear-gradient(160deg, ${k.palette.primary}, ${k.palette.tertiary})` : k.palette.surface,
            border: `${k.px(2)}px solid ${on ? k.palette.primary : k.palette.line}`,
            color: fg,
          },
          k.row(
            { alignItems: 'center', justifyContent: 'space-between', gap: k.px(10) },
            k.label(pl.name, 26, { fontWeight: 700, color: fg, maxWidth: k.px(pl.badge === undefined ? inner : inner * 0.48) }),
            pl.badge === undefined
              ? null
              : h(
                  'div',
                  {
                    style: {
                      display: 'block',
                      padding: `${k.px(6)}px ${k.px(14)}px`,
                      borderRadius: k.px(999),
                      background: on ? k.palette.onPrimary : k.palette.primary,
                      color: on ? k.palette.primary : k.palette.onPrimary,
                      fontSize: k.px(18),
                      fontWeight: 700,
                      fontFamily: k.font,
                      lineHeight: 1.2,
                      maxWidth: k.px(inner * 0.5),
                      lineClamp: '1 "…"',
                    },
                  },
                  pl.badge,
                ),
          ),
          k.row({ alignItems: 'flex-end', gap: k.px(10) }, price, pl.period === undefined ? null : k.label(pl.period, 21, { color: sub, paddingBottom: k.px(4), maxWidth: k.px(inner * 0.34) })),
          h('div', { style: { display: 'flex', height: k.px(2), background: on ? 'rgba(255,255,255,0.28)' : k.palette.line, marginTop: k.px(2), marginBottom: k.px(2) } }),
          ...pl.features.map((f) => k.row({ alignItems: 'center', gap: k.px(10) }, k.icon('check', k.px(20), on ? k.palette.onPrimary : k.palette.primary), k.label(f, 20, { color: fg, maxWidth: k.px(inner - 30) }))),
        );
      }),
    );
    return k.frame(k.col({ gap: k.px(24) }, title, k.row({ gap: k.px(gap), alignItems: 'stretch' }, ...cards)), { padding: k.px(52) });
  },
);
