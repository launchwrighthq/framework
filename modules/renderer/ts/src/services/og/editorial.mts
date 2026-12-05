// The text-led templates: `og.page`, `og.article` and `og.quote`.
import { z } from '@launchwrighthq/kernel';
import { h } from '../template.mts';
import { ogTemplate } from './define.mts';
import { ogImageSchema } from './image.mts';
import { baseProps, kit, line } from './layout.mts';

/** The width of the content box, in 1200-wide pixels: the card less two margins. */
export const CONTENT = 1072;

const person = z.object({ name: line(60), avatar: ogImageSchema.optional() });

/** `og.page`: a page title and subtitle on the brand background. */
export const ogPage = ogTemplate(
  'og.page',
  { ...baseProps, title: line(140), subtitle: line(240).optional(), eyebrow: line(40).optional() },
  async (p, ctx) => {
    const k = kit(p, ctx);
    const title = await k.fit(p.title, { width: 1000, sizes: [84, 76, 68, 60, 52, 46], maxLines: 3, lineHeight: 1.08 });
    const subtitle = p.subtitle === undefined ? null : await k.fit(p.subtitle, { width: 900, sizes: [34, 30, 27], maxLines: 2, weight: 400, lineHeight: 1.35, color: k.palette.muted });
    return k.frame(
      k.col(
        { gap: k.px(26) },
        h('div', { style: { display: 'flex', width: k.px(72), height: k.px(8), borderRadius: k.px(4), background: k.palette.primary } }),
        title,
        subtitle,
      ),
      p.eyebrow === undefined ? {} : { eyebrow: p.eyebrow },
    );
  },
  { wide: true },
);

/** `og.article`: title, author, date, reading time and a cover image. */
export const ogArticle = ogTemplate(
  'og.article',
  {
    ...baseProps,
    title: line(160),
    category: line(32).optional(),
    author: person.optional(),
    date: line(40).optional(),
    readingTime: line(30).optional(),
    cover: ogImageSchema.optional(),
  },
  async (p, ctx) => {
    const k = kit(p, ctx);
    const coverWidth = 470;
    const textWidth = p.cover === undefined ? 1000 : 1200 - coverWidth - 128;
    const title = await k.fit(p.title, {
      width: textWidth,
      sizes: p.cover === undefined ? [72, 64, 56, 50, 44] : [56, 50, 45, 40, 36],
      maxLines: p.cover === undefined ? 3 : 4,
      lineHeight: 1.12,
    });
    const meta = [p.date, p.readingTime].filter((v): v is string => v !== undefined).join('  ·  ');
    const byline =
      p.author === undefined && meta === ''
        ? null
        : k.row(
            { alignItems: 'center', gap: k.px(16), marginTop: k.px(6) },
            p.author === undefined ? null : k.avatar(p.author.avatar, p.author.name, k.px(60)),
            k.col(
              { gap: k.px(4), maxWidth: k.px(textWidth - 80) },
              p.author === undefined ? null : k.label(p.author.name, 26, { fontWeight: 700, color: k.palette.text }),
              meta === '' ? null : k.label(meta, 22, { color: k.palette.muted }),
            ),
          );
    const text = k.col({ gap: k.px(22), width: k.px(textWidth) }, p.category === undefined ? null : k.row({}, k.chip(p.category, 'primary')), title, byline);
    if (p.cover === undefined) return k.frame(text);
    return k.frame(text, { aside: { width: coverWidth, node: k.cover(p.cover, { width: k.px(coverWidth), height: ctx.height }) } });
  },
  { wide: true },
);

/** `og.quote`: a quote and its author. */
export const ogQuote = ogTemplate(
  'og.quote',
  { ...baseProps, quote: line(400), author: person.extend({ role: line(60).optional() }) },
  async (p, ctx) => {
    const k = kit(p, ctx);
    const quote = await k.fit(p.quote, { width: 1000, sizes: [54, 48, 42, 37, 33, 29], maxLines: 5, lineHeight: 1.22 });
    const mark = h('div', { style: { display: 'flex', alignSelf: 'flex-start', ...(k.rtl ? { transform: 'scaleX(-1)' } : {}) } }, k.icon('quote', k.px(64), k.palette.primary));
    const author = k.row(
      { alignItems: 'center', gap: k.px(18) },
      k.avatar(p.author.avatar, p.author.name, k.px(72), true),
      k.col(
        { gap: k.px(2), maxWidth: k.px(820) },
        k.label(p.author.name, 28, { fontWeight: 700, color: k.palette.text }),
        p.author.role === undefined ? null : k.label(p.author.role, 22, { color: k.palette.muted }),
      ),
    );
    return k.frame(k.col({ gap: k.px(24) }, mark, quote, author));
  },
);
