import { describe, expect, it } from 'vitest';
import {
  brandFontSpecs,
  cover,
  DEFAULT_BRAND,
  h,
  INK_SAMPLES,
  isRtl,
  kit,
  OG_FONTS,
  OG_TEMPLATES,
  ogBrandSchema,
  ogImageSchema,
  ogPalette,
  pngSize,
  RENDERER,
  type RenderNode,
  rtlText,
  sampleProps,
  stars,
  svgDataUri,
  type TemplateContext,
} from '../../../../src/index.mts';
import { bootRenderer } from '../../../support/renderer.mts';

const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50" viewBox="0 0 200 50"><rect width="200" height="50" rx="10" fill="#123456"/></svg>';
const PNG_1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function setup() {
  const app = await bootRenderer();
  return app.get(RENDERER).register(...OG_TEMPLATES);
}

function context(r: Awaited<ReturnType<typeof setup>>, locale = 'en'): TemplateContext {
  return { locale, width: 1200, height: 630, fontFamily: r.fonts.fontFamily(locale), h, measure: (node, width) => r.measure(node, width, locale) };
}

describe('og template library', () => {
  it('renders every template at its size with the sample props, 1200x630 and the .wide variants at 1600x900', async () => {
    const r = await setup();
    for (const t of OG_TEMPLATES) {
      const png = await r.render(t.id, sampleProps(t.id, 'en'), { locale: 'en' });
      expect({ id: t.id, size: pngSize(png.bytes) }).toEqual({ id: t.id, size: t.id.endsWith('.wide') ? { width: 1600, height: 900 } : { width: 1200, height: 630 } });
    }
    expect(OG_TEMPLATES.every((t) => /^og\.[a-z]+(\.wide)?$/.test(t.id))).toBe(true);
  });

  it('the built-in font draws Latin, Cyrillic, Greek, Arabic, Persian and Hebrew, and U+A789', async () => {
    const r = await setup();
    const regular = r.fonts.list().find((f) => f.family === OG_FONTS[0]?.family && f.weight === 400);
    expect(regular).toBeDefined();
    await r.fonts.checkFont(regular!);
    const bold = r.fonts.list().find((f) => f.family === OG_FONTS[1]?.family && f.weight === 700);
    await r.fonts.checkFont(bold!, { arabic: `${INK_SAMPLES.arabic}پچژگ۱۲۳`, latin: 'Hamburgefonstiv ãçõ ₽€₪ ꞉' });
  });

  it('fits text: the largest size that takes maxLines, else the last size clamped with an ellipsis', async () => {
    const r = await setup();
    const k = kit({ brand: DEFAULT_BRAND, theme: 'light' }, context(r));
    const style = (n: RenderNode): Record<string, string | number> => n.props.style ?? {};
    expect(style(await k.fit('Short', { width: 600, sizes: [60, 40], maxLines: 2 })).fontSize).toBe(60);
    const medium = 'A title that takes three lines at sixty pixels and two lines at forty';
    expect(style(await k.fit(medium, { width: 600, sizes: [60, 40], maxLines: 2 })).fontSize).toBe(40);
    const long = await k.fit(medium.repeat(4), { width: 600, sizes: [60, 40], maxLines: 2 });
    expect(style(long)).toMatchObject({ fontSize: 40, lineClamp: '2 "…"' });
  });

  it('lays out right to left for ar, fa and he, and keeps a time in order', async () => {
    expect(['ar', 'fa-IR', 'he', 'ur'].map(isRtl)).toEqual([true, true, true, true]);
    expect(['en', 'ru', 'ja', 'pt-BR'].map(isRtl)).toEqual([false, false, false, false]);
    expect(rtlText('۹:۳۰ تا 18:00, a:b')).toBe('۹꞉۳۰ تا 18꞉00, a:b');
    const r = await setup();
    const k = kit({ brand: DEFAULT_BRAND, theme: 'dark' }, context(r, 'ar'));
    expect(k.rtl).toBe(true);
    expect(k.frame('x').props.style).toMatchObject({ direction: 'rtl' });
  });

  it('takes a brand.json as it is, drops unknown keys and accepts the kebab-case variant', () => {
    const brand = ogBrandSchema.parse({ name: 'Acme', title: 'Acme app', colors: { seed: '#0b6e4f', variant: 'tonal-spot' }, copy: { tagline: 'x' }, logo: { light: LOGO } });
    expect(brand).toEqual({ name: 'Acme', colors: { seed: '#0b6e4f', variant: 'tonal-spot' }, logo: { light: LOGO } });
    expect(ogBrandSchema.safeParse({ name: 'A', colors: { seed: '#000000', variant: 'Vibrant' } }).success).toBe(true);
    expect(ogBrandSchema.safeParse({ name: 'A', colors: { seed: '#000000', variant: 'neon' } }).success).toBe(false);
    expect(brandFontSpecs({ fonts: [{ family: 'Brand', path: 'brand/acme/fonts/Brand.ttf' }] })).toEqual([{ family: 'Brand', path: 'brand/acme/fonts/Brand.ttf', scripts: ['latin'] }]);
  });

  it('refuses a logo or an image that names a file or a URL, also inside an embedded SVG', () => {
    const external = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><image href="/etc/passwd" width="1" height="1"/></svg>';
    const nested = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><image href="${svgDataUri(external)}" width="1" height="1"/></svg>`;
    for (const logo of [external, nested, '<!DOCTYPE svg><svg/>', '<html></html>']) {
      expect({ logo, success: ogBrandSchema.safeParse({ name: 'A', colors: { seed: '#000000' }, logo: { light: logo } }).success }).toEqual({ logo, success: false });
    }
    expect(ogImageSchema.safeParse({ src: 'https://example.com/a.png' }).success).toBe(false);
    expect(ogImageSchema.safeParse({ src: svgDataUri(nested) }).success).toBe(false);
    expect(ogImageSchema.parse({ src: PNG_1x1 })).toEqual({ src: PNG_1x1, focus: { x: 0.5, y: 0.5 } });
  });

  it('covers a box and keeps the focal point inside it', () => {
    const wide = { src: svgDataUri('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"/>'), focus: { x: 1, y: 0.5 } };
    const img = (cover(wide, { width: 100, height: 100 }).props.children as RenderNode).props;
    expect([img.width, img.height]).toEqual([400, 100]);
    expect(img.style).toMatchObject({ left: -300, top: 0 });
    const centre = (cover({ ...wide, focus: { x: 0.5, y: 0.5 } }, { width: 100, height: 100 }).props.children as RenderNode).props;
    expect(centre.style).toMatchObject({ left: -150 });
  });

  it('takes the colours from the Material roles of the seed, light and dark', () => {
    const light = ogPalette(DEFAULT_BRAND, 'light');
    const dark = ogPalette(DEFAULT_BRAND, 'dark');
    expect(light.bg).toMatch(/^#[0-9a-f]{6}$/);
    expect(light.bg).not.toBe(dark.bg);
    expect(light.primary).not.toBe(ogPalette({ ...DEFAULT_BRAND, colors: { seed: '#0b6e4f', variant: 'tonal-spot' } }, 'light').primary);
  });

  it('draws the brand logo of the scheme and names the brand font first', async () => {
    const r = await setup();
    const brand = { name: 'Acme', colors: { seed: '#0b6e4f' }, logo: { light: LOGO }, fonts: [{ family: 'Acme Sans', path: 'x.ttf' }] };
    const svg = Buffer.from((await r.render('og.page', { brand, title: 'Hello' }, { format: 'svg' })).bytes).toString('utf8');
    expect(svg).toContain('data:image/svg+xml;base64,');
    const k = kit({ brand: ogBrandSchema.parse(brand), theme: 'light' }, context(r));
    expect(k.font.startsWith("'Acme Sans', ")).toBe(true);
  });

  it('fills the rating stars from the reading start and takes one to four pricing plans', async () => {
    const r = await setup();
    const svgOf = (n: RenderNode): string => Buffer.from(String(n.props.src).split(',')[1] ?? '', 'base64').toString('utf8');
    const ltr = svgOf(stars(kit({ brand: DEFAULT_BRAND, theme: 'light' }, context(r)), 4.5, 24));
    expect(ltr).toContain('<rect x="0.00" y="0" width="124.00"');
    const rtl = svgOf(stars(kit({ brand: DEFAULT_BRAND, theme: 'light' }, context(r, 'he')), 4.5, 24));
    expect(rtl).toContain('<rect x="12.00" y="0" width="124.00"');
    const plan = { name: 'Pro', price: '$9' };
    for (const n of [1, 4]) await r.render('og.pricing', { plans: Array.from({ length: n }, () => plan) }, { format: 'svg' });
    await expect(r.render('og.pricing', { plans: Array.from({ length: 5 }, () => plan) })).rejects.toMatchObject({ code: 'renderer.props.invalid' });
  });

  it('takes one to four stats, up to three profile numbers, and an event without a cover or a calendar leaf', async () => {
    const r = await setup();
    const stat = { value: '42', label: 'Answers', delta: '-3%', trend: 'down' };
    for (const n of [1, 4]) await r.render('og.stats', { stats: Array.from({ length: n }, () => stat) }, { format: 'svg' });
    await expect(r.render('og.stats', { stats: Array.from({ length: 5 }, () => stat) })).rejects.toMatchObject({ code: 'renderer.props.invalid' });
    const figure = { value: '1', label: 'Post' };
    await expect(r.render('og.profile', { name: 'A', stats: [figure, figure, figure, figure] })).rejects.toMatchObject({ code: 'renderer.props.invalid' });
    for (const props of [{ title: 'Meetup', date: 'Friday' }, { title: 'Meetup', date: 'Friday', month: 'MAY', day: '9', place: 'Springfield' }]) {
      expect(pngSize((await r.render('og.event', props)).bytes)).toEqual({ width: 1200, height: 630 });
    }
  });
});
