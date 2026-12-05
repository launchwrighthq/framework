// The people and numbers templates: `og.profile`, `og.event` and `og.stats`.
import { z } from '@launchwrighthq/kernel';
import { h, type RenderNode } from '../template.mts';
import { ogTemplate } from './define.mts';
import { CONTENT } from './editorial.mts';
import { ogImageSchema } from './image.mts';
import { baseProps, type Kit, kit, line } from './layout.mts';

const figure = z.object({ value: line(16), label: line(24) });

/** `og.profile`: avatar, name, handle, bio and up to three numbers. */
export const ogProfile = ogTemplate(
  'og.profile',
  {
    ...baseProps,
    name: line(60),
    handle: line(40).optional(),
    bio: line(200).optional(),
    avatar: ogImageSchema.optional(),
    verified: z.boolean().default(false),
    stats: z.array(figure).max(3).default([]),
  },
  async (p, ctx) => {
    const k = kit(p, ctx);
    const avatarSize = 260;
    const width = CONTENT - avatarSize - 64;
    const nameWidth = p.verified ? width - 56 : width;
    const name = await k.fit(p.name, { width: nameWidth, sizes: [64, 56, 50, 44], maxLines: 2, lineHeight: 1.08, style: { width: 'auto', maxWidth: k.px(nameWidth) } });
    const bio = p.bio === undefined ? null : await k.fit(p.bio, { width, sizes: [28, 25, 23], maxLines: 2, weight: 400, lineHeight: 1.35, color: k.palette.muted });
    const stats =
      p.stats.length === 0
        ? null
        : k.row(
            { gap: k.px(48), marginTop: k.px(10) },
            ...p.stats.map((s) =>
              k.col({ gap: k.px(2), maxWidth: k.px((width - 96) / p.stats.length) }, k.label(s.value, 40, { fontWeight: 700, color: k.palette.text, lineHeight: 1.1 }), k.label(s.label, 21, { color: k.palette.muted })),
            ),
          );
    const text = k.col(
      { gap: k.px(12), width: k.px(width) },
      k.row({ alignItems: 'center', gap: k.px(14) }, name, p.verified ? k.icon('verified', k.px(42), k.palette.primary) : null),
      p.handle === undefined ? null : k.label(p.handle, 28, { color: k.palette.primary, fontWeight: 700, direction: 'ltr', textAlign: k.rtl ? 'right' : 'left' }),
      bio,
      stats,
    );
    return k.frame(k.row({ alignItems: 'center', gap: k.px(64) }, k.avatar(p.avatar, p.name, k.px(avatarSize), true), text));
  },
);

/** A calendar leaf: the month on a primary band and the day below it. */
function leaf(k: Kit, month: string, day: string): RenderNode {
  const w = k.px(132);
  return k.col(
    { width: w, borderRadius: k.px(24), overflow: 'hidden', background: k.palette.surfaceHigh, boxShadow: `0 ${k.px(12)}px ${k.px(32)}px rgba(0,0,0,0.25)`, flexShrink: 0 },
    h(
      'div',
      { style: { display: 'flex', justifyContent: 'center', padding: `${k.px(8)}px ${k.px(10)}px`, background: k.palette.primary } },
      k.label(month, 22, { fontWeight: 700, color: k.palette.onPrimary, textAlign: 'center', maxWidth: w - k.px(20) }),
    ),
    h('div', { style: { display: 'flex', justifyContent: 'center', padding: `${k.px(6)}px 0 ${k.px(12)}px`, fontSize: k.px(64), fontWeight: 700, lineHeight: 1.1, color: k.palette.text, fontFamily: k.font } }, day),
  );
}

/** `og.event`: title, date, time, place and a call to action, with an optional cover image. */
export const ogEvent = ogTemplate(
  'og.event',
  {
    ...baseProps,
    title: line(120),
    date: line(60),
    time: line(40).optional(),
    place: line(80).optional(),
    /** The month on the calendar leaf, for example `NOV`. The leaf shows when `month` and `day` are both set. */
    month: line(12).optional(),
    day: line(4).optional(),
    cta: line(30).optional(),
    cover: ogImageSchema.optional(),
  },
  async (p, ctx) => {
    const k = kit(p, ctx);
    const aside = 420;
    const hasLeaf = p.month !== undefined && p.day !== undefined;
    const width = p.cover !== undefined ? 1200 - aside - 128 : hasLeaf ? CONTENT - 132 - 56 : 1000;
    const title = await k.fit(p.title, { width, sizes: [58, 52, 46, 41, 37], maxLines: 3, lineHeight: 1.1 });
    const detail = (icon: 'calendar' | 'clock' | 'pin', text: string): RenderNode =>
      k.row({ alignItems: 'center', gap: k.px(14) }, k.icon(icon, k.px(28), k.palette.primary), k.label(text, 25, { color: k.palette.text, maxWidth: k.px(width - 42) }));
    const text = k.col(
      { gap: k.px(14), width: k.px(width) },
      title,
      k.col({ gap: k.px(10), marginTop: k.px(10) }, detail('calendar', p.date), p.time === undefined ? null : detail('clock', p.time), p.place === undefined ? null : detail('pin', p.place)),
      p.cta === undefined ? null : k.row({ marginTop: k.px(14) }, k.chip(p.cta, 'primary')),
    );
    const tile = hasLeaf ? leaf(k, p.month as string, p.day as string) : null;
    if (p.cover === undefined) return k.frame(tile === null ? text : k.row({ alignItems: 'center', justifyContent: 'space-between', gap: k.px(56) }, text, tile));
    const art = h(
      'div',
      { style: { display: 'flex', position: 'relative', width: k.px(aside), height: ctx.height } },
      k.cover(p.cover, { width: k.px(aside), height: ctx.height }),
      tile === null ? null : h('div', { style: { display: 'flex', position: 'absolute', top: k.px(56), ...(k.rtl ? { right: k.px(48) } : { left: k.px(48) }) } }, tile),
    );
    return k.frame(text, { aside: { width: aside, node: art } });
  },
  { wide: true },
);

const stat = z.object({
  value: line(16),
  label: line(40),
  /** The change, for example `+12%`. */
  delta: line(16).optional(),
  trend: z.enum(['up', 'down', 'flat']).optional(),
  /** Whether the change is good. Default: true unless `trend` is `down`. */
  positive: z.boolean().optional(),
});

/** `og.stats`: up to four numbers with labels. */
export const ogStats = ogTemplate(
  'og.stats',
  { ...baseProps, title: line(80).optional(), subtitle: line(120).optional(), stats: z.array(stat).min(1).max(4) },
  async (p, ctx) => {
    const k = kit(p, ctx);
    const gap = 20;
    const n = p.stats.length;
    const inner = (CONTENT - gap * (n - 1)) / n - 52;
    const title = p.title === undefined ? null : await k.fit(p.title, { width: CONTENT, sizes: [50, 44, 38], maxLines: 1, lineHeight: 1.15 });
    const subtitle = p.subtitle === undefined ? null : k.label(p.subtitle, 26, { color: k.palette.muted });
    const tiles = await Promise.all(
      p.stats.map(async (s) => {
        const good = s.positive ?? s.trend !== 'down';
        const value = await k.fit(s.value, { width: inner, sizes: n >= 4 ? [50, 44, 38, 32, 28] : [64, 56, 48, 42, 36], maxLines: 1, lineHeight: 1.05, color: k.palette.primary });
        const label = await k.fit(s.label, { width: inner, sizes: [22], maxLines: 2, weight: 400, lineHeight: 1.3, color: k.palette.muted });
        const delta =
          s.delta === undefined
            ? null
            : k.row(
                {
                  alignItems: 'center',
                  gap: k.px(6),
                  padding: `${k.px(5)}px ${k.px(12)}px`,
                  borderRadius: k.px(999),
                  background: good ? k.palette.tertiaryContainer : k.palette.errorContainer,
                },
                s.trend === undefined ? null : k.icon(s.trend, k.px(18), good ? k.palette.onTertiaryContainer : k.palette.onErrorContainer),
                k.label(s.delta, 19, { fontWeight: 700, color: good ? k.palette.onTertiaryContainer : k.palette.onErrorContainer, direction: 'ltr' }),
              );
        return k.col(
          { flexGrow: 1, flexBasis: 0, gap: k.px(10), padding: k.px(24), borderRadius: k.px(26), background: k.palette.surface, border: `${k.px(2)}px solid ${k.palette.line}` },
          value,
          label,
          delta === null ? null : k.row({ marginTop: k.px(4) }, delta),
        );
      }),
    );
    return k.frame(k.col({ gap: k.px(28) }, k.col({ gap: k.px(6) }, title, subtitle), k.row({ gap: k.px(gap), alignItems: 'stretch' }, ...tiles)));
  },
  { wide: true },
);
