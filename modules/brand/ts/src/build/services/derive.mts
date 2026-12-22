// Every derived file of one brand, from its masters alone. The function is pure: the
// same masters give the same bytes, which is what makes `lw brand check` a byte compare.
import { buildManifest, type ManifestIcon } from '@launchwrighthq/client';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { contrastRatio, type ThemeTokens, type Variant } from '@launchwrighthq/ui';
import { buildTokens } from '@launchwrighthq/ui/theme';
import type { OutputGroup } from '../../config.mts';
import { type Brand, type MasterFile, MASTER_FILES, uiVariant } from '../../services/brand-json.mts';
import { inkReach, SAFE_RADIUS, svg } from './monogram.mts';
import { num } from './outline.mts';
import { encodeIco, renderPng } from './raster.mts';
import { assertMaster, cssDataUri, nest, squareTile, svgBox, tileFill, widthAt, withoutTile } from './svg.mts';

/** The inputs of one brand: its parsed `brand.json` and the bytes of its masters. */
export interface BrandSource {
  slug: string;
  brand: Brand;
  masters: Record<MasterFile, string>;
  /** The files of `splash/`, sorted by name. */
  splash: Array<{ name: string; bytes: Buffer }>;
  /** The font and licence files that `brand.json` `fonts` names. */
  fonts: Array<{ name: string; bytes: Buffer }>;
  /** The URL path of the `web` group, for the manifest icons. */
  publicPath: string;
}

/** One derived file: its group and its path inside the group's folder. */
export interface DerivedFile {
  group: OutputGroup;
  path: string;
  bytes: Buffer;
}

/** The light and dark colour roles of a brand. Throws `ui.tokens.contrast` when a pair fails WCAG. */
export function brandTokens(brand: Brand): ThemeTokens {
  return buildTokens({ seed: brand.colors.seed, variant: uiVariant(brand.colors.variant) as Variant });
}

/** The ground that the splash, the og card and the BotFather picture sit on. */
export function groundOf(brand: Brand, tokens: ThemeTokens): string {
  return brand.colors.background ?? tokens.dark.surface;
}

/** True when `ground` is dark, so it takes the light-ink logo. */
export function isDark(ground: string): boolean {
  return contrastRatio(ground, '#ffffff') >= contrastRatio(ground, '#000000');
}

/** The side of the square that the maskable icon is measured at. */
const MEASURE_PX = 256;

/**
 * The maskable icon: the squared tile, its content scaled about the centre so the ink of the mark
 * stays inside Android's safe circle (80 % of the side), on a full-bleed ground of the tile fill.
 */
export function maskableSvg(square: string): string {
  const where = 'logo-square.svg';
  const squared = squareTile(square, where);
  const box = svgBox(squared, where);
  const side = Math.min(box.w, box.h);
  const reachUnits = (inkReach(withoutTile(square, where), MEASURE_PX) * box.w) / MEASURE_PX;
  const safe = side * SAFE_RADIUS;
  const scale = reachUnits > safe ? Number((safe / reachUnits).toFixed(4)) : 1;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const body =
    `<rect x="${num(box.x)}" y="${num(box.y)}" width="${num(box.w)}" height="${num(box.h)}" fill="${tileFill(square, where)}"/>` +
    `<g transform="translate(${num(cx)} ${num(cy)}) scale(${scale}) translate(${num(-cx)} ${num(-cy)})">${box.inner}</g>`;
  return svg(box.w, box.h, body, `${num(box.x)} ${num(box.y)} ${num(box.w)} ${num(box.h)}`);
}

/** A card of `width` x `height` on `ground`, with `logo` centred at height `logoHeight`. */
function card(width: number, height: number, ground: string, logo: string, logoHeight: number, where: string): string {
  const box = svgBox(logo, where);
  const w = Math.min(widthAt(box, logoHeight), width * 0.8);
  const h = (w * box.h) / box.w;
  return svg(width, height, `<rect width="${width}" height="${height}" fill="${ground}"/>${nest(box, (width - w) / 2, (height - h) / 2, w, h)}`);
}

/** The og base: the ground, the logo at the top left, an accent band. The renderer adds the text. */
function ogBase(brand: Brand, tokens: ThemeTokens, logos: { light: string; dark: string }): string {
  const ground = brand.colors.background ?? tokens.light.surface;
  const [logo, where] = isDark(ground) ? [logos.light, 'logo-light.svg'] : [logos.dark, 'logo-dark.svg'];
  const box = svgBox(logo, where);
  const h = 96;
  const w = Math.min(widthAt(box, h), 1040);
  return svg(
    1200,
    630,
    `<rect width="1200" height="630" fill="${ground}"/><rect y="614" width="1200" height="16" fill="${tokens.light.primary}"/>${nest(box, 80, 80, w, (w * box.h) / box.w)}`,
  );
}

function json(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function cssString(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;
}

/** `brand-splash.css`: the custom properties of the pre-boot splash. */
function splashCss(source: BrandSource, tokens: ThemeTokens): string {
  const { brand, masters } = source;
  const ground = groundOf(brand, tokens);
  const dark = isDark(ground);
  const roles = dark ? tokens.dark : tokens.light;
  const lines = [
    `/* GENERATED by lw brand build from brand/${source.slug}/. Do not edit: change a master and run lw brand build. */`,
    ':root {',
    `  --lw-brand-splash-bg: ${ground};`,
    `  --lw-brand-splash-ink: ${roles['on-surface']};`,
    `  --lw-brand-splash-accent: ${roles.primary};`,
    `  --lw-brand-splash-title: ${cssString(brand.copy?.splashTitle ?? brand.title)};`,
    `  --lw-brand-splash-logo: ${cssDataUri(dark ? masters['logo-light.svg'] : masters['logo-dark.svg'])};`,
    `  --lw-brand-splash-mark: ${cssDataUri(masters['mark.svg'])};`,
  ];
  const art = source.splash[0];
  if (art) lines.push(`  --lw-brand-splash-art: url("splash/${art.name}");`);
  lines.push('}', '');
  return lines.join('\n');
}

/** The BotFather texts: name, about (120 characters) and description (512 characters). */
function botfatherText(brand: Brand): string {
  const about = (brand.copy?.tagline ?? brand.seo.description).slice(0, 120);
  return [
    `name: ${brand.name}`,
    `about: ${about}`,
    `description: ${brand.seo.description.slice(0, 512)}`,
    'userpic: userpic.png (640 x 640)',
    'description picture: description.png (640 x 360)',
    '',
  ].join('\n');
}

/**
 * Every derived file of `source`, by group. Throws LaunchwrightError `brand.master` for a master
 * that cannot be read, and `ui.tokens.contrast` when the palette fails the WCAG check.
 */
export function deriveBrand(source: BrandSource): DerivedFile[] {
  const { brand, masters } = source;
  for (const file of MASTER_FILES) assertMaster(masters[file], `brand/${source.slug}/${file}`);
  const tokens = brandTokens(brand);
  const square = masters['logo-square.svg'];
  const app = squareTile(square, 'logo-square.svg');
  const maskable = maskableSvg(square);
  const ground = groundOf(brand, tokens);
  const darkGround = isDark(ground);
  const groundLogo = darkGround ? masters['logo-light.svg'] : masters['logo-dark.svg'];
  const groundLogoName = darkGround ? 'logo-light.svg' : 'logo-dark.svg';
  const out: DerivedFile[] = [];
  const add = (group: OutputGroup, path: string, bytes: Buffer | string) => out.push({ group, path, bytes: typeof bytes === 'string' ? Buffer.from(bytes) : bytes });

  // web: the favicon set, the app and maskable icons, the manifest and the runtime facts.
  const base = source.publicPath.endsWith('/') ? source.publicPath : `${source.publicPath}/`;
  const icons: ManifestIcon[] = [
    { src: `${base}icons/icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: `${base}icons/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: `${base}icons/maskable-192.png`, sizes: '192x192', type: 'image/png', purpose: 'maskable' },
    { src: `${base}icons/maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ];
  const manifest = buildManifest(
    {
      name: brand.name,
      title: brand.title,
      manifest: {
        ...brand.manifest,
        themeColor: brand.manifest.themeColor ?? tokens.light.primary,
        backgroundColor: brand.manifest.backgroundColor ?? brand.colors.background ?? tokens.light.surface,
      },
    },
    { icons, scope: base },
  );
  const extra = {
    ...(brand.manifest.orientation ? { orientation: brand.manifest.orientation } : {}),
    ...(brand.manifest.categories ? { categories: brand.manifest.categories } : {}),
  };
  add('web', 'favicon.svg', square);
  add('web', 'favicon.ico', encodeIco([16, 32, 48].map((size) => ({ size, png: renderPng(square, size) }))));
  add('web', 'apple-touch-icon.png', renderPng(app, 180));
  add('web', 'icons/icon-192.png', renderPng(square, 192));
  add('web', 'icons/icon-512.png', renderPng(square, 512));
  add('web', 'icons/maskable-192.png', renderPng(maskable, 192));
  add('web', 'icons/maskable-512.png', renderPng(maskable, 512));
  add('web', 'manifest.webmanifest', json({ ...manifest, ...extra }));
  add('web', 'brand.json', json({ name: brand.name, title: brand.title, ...(brand.copy ? { copy: brand.copy } : {}), ...(brand.social ? { social: brand.social } : {}) }));

  // splash: the pre-boot splash properties and the art they point at.
  add('splash', 'brand-splash.css', splashCss(source, tokens));
  for (const art of source.splash) add('splash', `splash/${art.name}`, art.bytes);

  // og: the base card that the renderer draws its text on.
  const og = ogBase(brand, tokens, { light: masters['logo-light.svg'], dark: masters['logo-dark.svg'] });
  add('og', 'og-base.svg', og);
  add('og', 'og-base.png', renderPng(og, 1200));

  // email: the header at twice its 600 x 120 display size.
  add('email', 'email-header.png', renderPng(card(1200, 240, tokens.light.surface, masters['logo-dark.svg'], 112, 'logo-dark.svg'), 1200));

  // telegram: what an operator uploads to BotFather.
  add('telegram', 'userpic.png', renderPng(maskable, 640));
  add('telegram', 'description.png', renderPng(card(640, 360, ground, groundLogo, 72, groundLogoName), 640));
  add('telegram', 'botfather.txt', botfatherText(brand));

  // fonts: the faces, for a renderer that sets text in them.
  for (const font of source.fonts) add('fonts', font.name, font.bytes);

  const seen = new Set<string>();
  for (const f of out) {
    const key = `${f.group}/${f.path}`;
    if (seen.has(key)) throw new LaunchwrightError('brand.derive.collision', `two derived files are ${key}`, { context: { slug: source.slug, key } });
    seen.add(key);
  }
  return out;
}
