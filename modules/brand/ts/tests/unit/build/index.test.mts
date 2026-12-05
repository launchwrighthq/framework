// `lw brand build` derives every asset from the masters, and `lw brand check` fails when a
// derived file differs.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { brandConfig } from '../../../src/config.mts';
import { icoSizes, inkReach, maskableSvg, planBuild, pngSize } from '../../../src/build/index.mts';
import { brandCommand } from '../../../src/commands/brand.command.mts';

interface Run {
  code: number;
  out: string[];
  err: string[];
}

async function run(args: string[], cwd: string, config: Record<string, unknown> = {}): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await brandCommand.run(args, { cwd, out: (l) => out.push(l), err: (l) => err.push(l), config });
  return { code, out, err };
}

function project(): string {
  return mkdtempSync(join(tmpdir(), 'lw-brand-build-'));
}

async function built(slug = 'acme'): Promise<string> {
  const root = project();
  expect((await run(['new', slug, '--name', 'Acme', '--seed', '#1f6f5c'], root)).code).toBe(0);
  expect((await run(['build'], root)).code).toBe(0);
  return root;
}

const WEB = 'apps/client/public';
const DERIVED = [
  `${WEB}/favicon.svg`,
  `${WEB}/favicon.ico`,
  `${WEB}/apple-touch-icon.png`,
  `${WEB}/icons/icon-192.png`,
  `${WEB}/icons/icon-512.png`,
  `${WEB}/icons/maskable-192.png`,
  `${WEB}/icons/maskable-512.png`,
  `${WEB}/manifest.webmanifest`,
  `${WEB}/brand.json`,
  'apps/client/src/derived/brand-splash.css',
  'apps/client/src/derived/splash/ground.svg',
  'apps/api/src/derived/brand/acme/og-base.svg',
  'apps/api/src/derived/brand/acme/og-base.png',
  'apps/api/src/derived/brand/acme/email-header.png',
  'brand/acme/telegram/out/userpic.png',
  'brand/acme/telegram/out/description.png',
  'brand/acme/telegram/out/botfather.txt',
  'brand/preview.html',
];

describe('lw brand new', () => {
  it('writes brand.json, the four masters, a splash ground and the face with its licence', async () => {
    const root = project();
    const { code, out } = await run(['new', 'acme', '--seed', '#1F6F5C'], root);
    expect(code).toBe(0);
    expect(out.slice(0, -1)).toEqual(
      ['brand.json', 'logo-light.svg', 'logo-dark.svg', 'mark.svg', 'logo-square.svg', 'splash/ground.svg', 'fonts/NotoSans-Subset.ttf', 'fonts/OFL.txt'].map((p) => `wrote brand/acme/${p}`),
    );
    const brand = JSON.parse(readFileSync(join(root, 'brand/acme/brand.json'), 'utf8')) as Record<string, any>;
    expect(brand).toMatchObject({ name: 'Acme', title: 'Acme', colors: { seed: '#1f6f5c', variant: 'tonal-spot' } });
    expect(brand.fonts).toEqual([{ family: 'Noto Sans', role: 'display', file: 'fonts/NotoSans-Subset.ttf', licence: 'fonts/OFL.txt' }]);
    for (const m of ['logo-light.svg', 'logo-dark.svg', 'mark.svg', 'logo-square.svg']) expect(readFileSync(join(root, 'brand/acme', m), 'utf8')).not.toMatch(/<text|font-family/);
  });

  it('refuses a folder with files, a bad slug and a bad variant', async () => {
    const root = project();
    await run(['new', 'acme'], root);
    expect((await run(['new', 'acme'], root)).err[0]).toMatch(/^lw brand new: .*brand\/acme exists and holds files; pass --force/);
    expect((await run(['new', 'acme', '--force', '--name', 'Acme Two'], root)).code).toBe(0);
    expect((await run(['new', 'Bad Slug'], root)).err[0]).toMatch(/is not a slug/);
    expect((await run(['new', 'x', '--variant', 'loud'], root)).code).toBe(2);
  });
});

describe('lw brand build', () => {
  it('derives every file into the configured app folders and records the machine', async () => {
    const root = await built();
    expect(DERIVED.filter((path) => !existsSync(join(root, path)))).toEqual([]);
    const env = JSON.parse(readFileSync(join(root, 'brand/render-env.json'), 'utf8')) as Record<string, string>;
    expect(env).toMatchObject({ platform: process.platform, arch: process.arch });
    expect(env.resvg).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('draws the sizes each platform asks for', async () => {
    const root = await built();
    const size = (p: string) => pngSize(readFileSync(join(root, p)));
    expect(icoSizes(readFileSync(join(root, WEB, 'favicon.ico')))).toEqual([16, 32, 48]);
    expect(size(`${WEB}/apple-touch-icon.png`)).toEqual({ width: 180, height: 180 });
    expect(size(`${WEB}/icons/maskable-512.png`)).toEqual({ width: 512, height: 512 });
    expect(size('apps/api/src/derived/brand/acme/og-base.png')).toEqual({ width: 1200, height: 630 });
    expect(size('apps/api/src/derived/brand/acme/email-header.png')).toEqual({ width: 1200, height: 240 });
    expect(size('brand/acme/telegram/out/userpic.png')).toEqual({ width: 640, height: 640 });
    expect(size('brand/acme/telegram/out/description.png')).toEqual({ width: 640, height: 360 });
  });

  it('writes the web manifest, the runtime facts and the splash properties from brand.json', async () => {
    const root = await built();
    const manifest = JSON.parse(readFileSync(join(root, WEB, 'manifest.webmanifest'), 'utf8')) as Record<string, any>;
    expect(manifest).toMatchObject({ name: 'Acme', short_name: 'Acme', start_url: '/', display: 'standalone' });
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/);
    expect(manifest.icons.map((i: { src: string; purpose: string }) => `${i.src} ${i.purpose}`)).toEqual([
      '/icons/icon-192.png any',
      '/icons/icon-512.png any',
      '/icons/maskable-192.png maskable',
      '/icons/maskable-512.png maskable',
    ]);
    const css = readFileSync(join(root, 'apps/client/src/derived/brand-splash.css'), 'utf8');
    expect(css).toContain('--lw-brand-splash-title: "Acme";');
    expect(css).toContain('--lw-brand-splash-logo: url("data:image/svg+xml,');
    expect(css).toContain('--lw-brand-splash-art: url("splash/ground.svg");');
    expect(readFileSync(join(root, 'brand/acme/telegram/out/botfather.txt'), 'utf8')).toContain('about: Acme.');
  });

  it('is deterministic: a second build writes nothing, and a fresh plan has the same bytes', async () => {
    const root = await built();
    const again = await run(['build'], root);
    expect(again.out).toEqual([`brand build: 1 brands, ${DERIVED.length} files, 0 written`]);
    const cfg = brandConfig.parse({});
    const [a, b] = [await planBuild(root, cfg), await planBuild(root, cfg)];
    expect(a.files.map((f) => f.bytes.toString('base64'))).toEqual(b.files.map((f) => f.bytes.toString('base64')));
  });

  it('writes one brand per {slug} folder, and the folders without {slug} from config brand.default', async () => {
    const root = await built();
    await run(['new', 'beta', '--name', 'Beta', '--seed', '#6a1b9a'], root);
    expect((await run(['build'], root)).err[0]).toMatch(/brand\.outputs\.web .* holds one brand, and brand\/ has several; set config brand\.default/);
    const config = { brand: { default: 'beta' } };
    expect((await run(['build'], root, config)).code).toBe(0);
    expect(existsSync(join(root, 'apps/api/src/derived/brand/beta/og-base.png'))).toBe(true);
    expect(JSON.parse(readFileSync(join(root, WEB, 'manifest.webmanifest'), 'utf8')).name).toBe('Beta');
    expect((await run(['check'], root, config)).code).toBe(0);
    expect((await run(['build'], root, { brand: { default: 'gamma' } })).err[0]).toMatch(/brand\.default is gamma, but brand\/ has no such brand/);
  });

  it('skips a group whose folder is false', async () => {
    const root = project();
    await run(['new', 'acme'], root);
    const config = { brand: { outputs: { telegram: false, email: false } } };
    expect((await run(['build'], root, config)).code).toBe(0);
    expect(existsSync(join(root, 'brand/acme/telegram'))).toBe(false);
    expect(existsSync(join(root, 'apps/api/src/derived/brand/acme/email-header.png'))).toBe(false);
  });

  it('refuses a brand without masters, and a master with text', async () => {
    const root = project();
    await run(['new', 'acme'], root);
    rmSync(join(root, 'brand/acme/mark.svg'));
    expect((await run(['build'], root)).err[0]).toMatch(/^lw brand build: brand acme has no mark\.svg; run lw brand new acme/);
    writeFileSync(join(root, 'brand/acme/mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>A</text></svg>');
    expect((await run(['build'], root)).err[0]).toMatch(/mark\.svg: holds a <text> element; outline the text/);
  });
});

describe('lw brand check', () => {
  it('passes right after a build', async () => {
    const root = await built();
    expect(await run(['check'], root)).toEqual({ code: 0, out: [`brand check: ${DERIVED.length} files match the masters`], err: [] });
  });

  it('fails and names a derived file that differs by one byte, or that is missing', async () => {
    const root = await built();
    const icon = join(root, WEB, 'icons/icon-192.png');
    const bytes = readFileSync(icon);
    bytes[bytes.length - 20] = (bytes[bytes.length - 20] ?? 0) ^ 0x01;
    writeFileSync(icon, bytes);
    rmSync(join(root, 'brand/acme/telegram/out/botfather.txt'));
    const check = await run(['check'], root);
    expect(check.code).toBe(1);
    expect(check.out).toEqual([`${WEB}/icons/icon-192.png: differs; run lw brand build`, 'brand/acme/telegram/out/botfather.txt: missing; run lw brand build']);
    expect((await run(['build'], root)).out).toHaveLength(3);
    expect((await run(['check'], root)).code).toBe(0);
  });

  it('fails after a master changes until the next build', async () => {
    const root = await built();
    const file = join(root, 'brand/acme/brand.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('#1f6f5c', '#b71c1c'));
    const check = await run(['check'], root);
    expect(check.code).toBe(1);
    expect(check.out).toContain(`${WEB}/manifest.webmanifest: differs; run lw brand build`);
    expect(check.out).toContain('apps/client/src/derived/brand-splash.css: differs; run lw brand build');
  });

  it('notes a render on another machine', async () => {
    const root = await built();
    writeFileSync(join(root, 'brand/render-env.json'), JSON.stringify({ platform: 'plan9', arch: 'mips', resvg: '0.0.1' }));
    writeFileSync(join(root, WEB, 'favicon.svg'), '<svg/>');
    const check = await run(['check'], root);
    expect(check.out.at(-1)).toMatch(/^note: the committed files were rendered on plan9\/mips resvg@0\.0\.1, this machine is /);
  });
});

describe('maskableSvg', () => {
  const square = (r: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" rx="56" fill="#123456"/><circle cx="128" cy="128" r="${r}" fill="#ffffff"/></svg>`;
  const scaleOf = (svg: string) => Number(/scale\(([\d.]+)\)/.exec(svg)?.[1]);

  it('scales a mark that leaves the 80 % circle into it, about the centre, on a full-bleed ground', () => {
    const out = maskableSvg(square(120));
    expect(scaleOf(out)).toBeGreaterThan(0.8);
    expect(scaleOf(out)).toBeLessThan(0.87);
    expect(out).toContain('<rect x="0" y="0" width="256" height="256" fill="#123456"/>');
    expect(out).toContain('rx="0"');
    const ink = out.replace(/<rect[^>]*\/>/g, '');
    expect(inkReach(ink, 256)).toBeLessThanOrEqual(256 * 0.4 + 1);
  });

  it('keeps a mark that already fits', () => {
    expect(scaleOf(maskableSvg(square(60)))).toBe(1);
  });
});

describe('lw brand preview and usage', () => {
  it('writes brand/preview.html with each master and each derived image', async () => {
    const root = project();
    await run(['new', 'acme'], root);
    expect((await run(['preview'], root)).out).toEqual(['wrote brand/preview.html']);
    const html = readFileSync(join(root, 'brand/preview.html'), 'utf8');
    expect(html).toContain('src="acme/logo-light.svg"');
    expect(html).toContain('src="../apps/client/public/icons/maskable-512.png"');
  });

  it('prints the usage and exits 2', async () => {
    for (const args of [[], ['paint'], ['new'], ['build', 'extra'], ['check', '--force']]) {
      const { code, err } = await run(args, project());
      expect({ args, code }).toEqual({ args, code: 2 });
      expect(err.some((line) => line.startsWith('usage: lw brand new'))).toBe(true);
    }
  });
});
