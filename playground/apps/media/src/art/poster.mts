// Poster and hero art drawn in code as SVG: a gradient sky, one landscape motif and the title.
// No photo and no face. The same seed gives the same picture on every render.

export type Motif = 'aurora' | 'harbor' | 'city' | 'dunes' | 'forest' | 'orbit' | 'waves' | 'grid';

export interface ArtSpec {
  motif: Motif;
  /** Top of the sky, bottom of the sky, and the light colour of the motif. */
  colors: readonly [string, string, string];
  seed: number;
}

type Rng = () => number;

/** A small deterministic random source (mulberry32). */
function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n: number): string => n.toFixed(1);

function stars(rand: Rng, w: number, h: number, count: number): string {
  return Array.from({ length: count }, () => `<circle cx="${r1(rand() * w)}" cy="${r1(rand() * h)}" r="${r1(0.6 + rand() * 1.4)}" fill="#fff" opacity="${(0.3 + rand() * 0.6).toFixed(2)}"/>`).join('');
}

function wave(w: number, y: number, amp: number, phase: number, close: boolean, h: number): string {
  const steps = 8;
  const pts = Array.from({ length: steps + 1 }, (_, i) => `${r1((w / steps) * i)},${r1(y + Math.sin(i * 0.9 + phase) * amp)}`);
  return close ? `M0,${h} L${pts.join(' L')} L${w},${h} Z` : `M${pts.join(' L')}`;
}

function aurora(rand: Rng, w: number, h: number, light: string): string {
  const bands = [0.25, 0.35, 0.45].map((y, i) => `<path d="${wave(w, h * y, h * 0.06, rand() * 6, false, h)}" stroke="${light}" stroke-width="${18 - i * 5}" fill="none" opacity="${0.35 - i * 0.08}" stroke-linecap="round"/>`);
  return `${stars(rand, w, h * 0.6, 30)}${bands.join('')}<path d="${wave(w, h * 0.78, h * 0.03, rand() * 6, true, h)}" fill="#05060a" opacity=".85"/>`;
}

function harbor(rand: Rng, w: number, h: number, light: string): string {
  const moon = `<circle cx="${r1(w * (0.6 + rand() * 0.2))}" cy="${r1(h * 0.28)}" r="${r1(w * 0.14)}" fill="${light}" opacity=".9"/>`;
  const sea = `<rect x="0" y="${r1(h * 0.62)}" width="${w}" height="${r1(h * 0.38)}" fill="#04070d" opacity=".75"/>`;
  const ripples = Array.from({ length: 6 }, (_, i) => `<rect x="${r1(w * (0.45 + rand() * 0.3))}" y="${r1(h * (0.66 + i * 0.045))}" width="${r1(w * (0.1 + rand() * 0.15))}" height="2" rx="1" fill="${light}" opacity="${(0.5 - i * 0.06).toFixed(2)}"/>`);
  const tower = `<path d="M${r1(w * 0.2)},${r1(h * 0.62)} L${r1(w * 0.23)},${r1(h * 0.36)} L${r1(w * 0.27)},${r1(h * 0.36)} L${r1(w * 0.3)},${r1(h * 0.62)} Z" fill="#0b0f18"/><rect x="${r1(w * 0.225)}" y="${r1(h * 0.31)}" width="${r1(w * 0.05)}" height="${r1(h * 0.05)}" fill="${light}"/>`;
  return `${stars(rand, w, h * 0.5, 18)}${moon}${sea}${ripples.join('')}${tower}`;
}

function city(rand: Rng, w: number, h: number, light: string): string {
  const out: string[] = [];
  let x = 0;
  while (x < w) {
    const bw = w * (0.08 + rand() * 0.1);
    const bh = h * (0.2 + rand() * 0.35);
    out.push(`<rect x="${r1(x)}" y="${r1(h * 0.78 - bh)}" width="${r1(bw)}" height="${r1(bh + h * 0.22)}" fill="#070910" opacity=".92"/>`);
    for (let i = 0; i < 5; i += 1) out.push(`<rect x="${r1(x + bw * (0.2 + rand() * 0.6))}" y="${r1(h * 0.78 - bh * (0.15 + rand() * 0.8))}" width="3" height="4" fill="${light}" opacity="${(0.5 + rand() * 0.5).toFixed(2)}"/>`);
    x += bw + w * 0.01;
  }
  return `<circle cx="${r1(w * 0.3)}" cy="${r1(h * 0.3)}" r="${r1(w * 0.2)}" fill="${light}" opacity=".25"/>${out.join('')}`;
}

function dunes(rand: Rng, w: number, h: number, light: string): string {
  const sun = `<circle cx="${r1(w * (0.3 + rand() * 0.4))}" cy="${r1(h * 0.4)}" r="${r1(w * 0.18)}" fill="${light}" opacity=".85"/>`;
  const layers = [0.55, 0.66, 0.78].map((y, i) => `<path d="M0,${h} Q${r1(w * (0.2 + rand() * 0.3))},${r1(h * (y - 0.12))} ${r1(w * 0.6)},${r1(h * y)} T${w},${r1(h * (y - 0.04))} L${w},${h} Z" fill="#120806" opacity="${(0.45 + i * 0.2).toFixed(2)}"/>`);
  return `${sun}${layers.join('')}`;
}

function forest(rand: Rng, w: number, h: number, light: string): string {
  const rows = [0.62, 0.72, 0.84].map((y, row) =>
    Array.from({ length: 9 }, (_, i) => {
      const cx = (w / 8) * i + (rand() - 0.5) * w * 0.08;
      const th = h * (0.16 + rand() * 0.12);
      return `<path d="M${r1(cx)},${r1(h * y - th)} L${r1(cx + w * 0.07)},${r1(h * y)} L${r1(cx - w * 0.07)},${r1(h * y)} Z" fill="#03100b" opacity="${(0.55 + row * 0.2).toFixed(2)}"/>`;
    }).join(''),
  );
  return `${stars(rand, w, h * 0.4, 14)}<circle cx="${r1(w * 0.72)}" cy="${r1(h * 0.22)}" r="${r1(w * 0.09)}" fill="${light}"/>${rows.join('')}<rect x="0" y="${r1(h * 0.84)}" width="${w}" height="${r1(h * 0.16)}" fill="#020806"/>`;
}

function orbit(rand: Rng, w: number, h: number, light: string): string {
  const cx = w * 0.5;
  const cy = h * 0.42;
  const pr = w * 0.22;
  return `${stars(rand, w, h, 40)}<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(pr)}" fill="${light}" opacity=".9"/><circle cx="${r1(cx - pr * 0.3)}" cy="${r1(cy - pr * 0.3)}" r="${r1(pr * 0.7)}" fill="#fff" opacity=".15"/><ellipse cx="${r1(cx)}" cy="${r1(cy)}" rx="${r1(pr * 1.8)}" ry="${r1(pr * 0.35)}" fill="none" stroke="#fff" stroke-width="3" opacity=".55" transform="rotate(-18 ${r1(cx)} ${r1(cy)})"/>`;
}

function waves(rand: Rng, w: number, h: number, light: string): string {
  const lines = Array.from({ length: 9 }, (_, i) => `<path d="${wave(w, h * (0.35 + i * 0.06), h * 0.025, rand() * 6 + i * 0.4, false, h)}" stroke="${light}" stroke-width="2" fill="none" opacity="${(0.15 + i * 0.07).toFixed(2)}"/>`);
  return `<circle cx="${r1(w * 0.5)}" cy="${r1(h * 0.28)}" r="${r1(w * 0.16)}" fill="${light}" opacity=".6"/>${lines.join('')}`;
}

function grid(rand: Rng, w: number, h: number, light: string): string {
  const horizon = h * 0.55;
  const sun = `<circle cx="${r1(w / 2)}" cy="${r1(horizon)}" r="${r1(w * 0.26)}" fill="${light}" opacity=".9"/>`;
  const cuts = Array.from({ length: 5 }, (_, i) => `<rect x="0" y="${r1(horizon - w * 0.04 * (i + 1) - i * 3)}" width="${w}" height="${r1(2 + i)}" fill="#000" opacity=".35"/>`);
  const floor = `<rect x="0" y="${r1(horizon)}" width="${w}" height="${r1(h - horizon)}" fill="#07020f"/>`;
  const rays = Array.from({ length: 11 }, (_, i) => `<line x1="${r1(w / 2)}" y1="${r1(horizon)}" x2="${r1((w / 10) * i * 2 - w / 2)}" y2="${h}" stroke="${light}" stroke-width="1.5" opacity=".45"/>`);
  const rungs = Array.from({ length: 6 }, (_, i) => `<line x1="0" y1="${r1(horizon + (h - horizon) * ((i + 1) / 6) ** 1.6)}" x2="${w}" y2="${r1(horizon + (h - horizon) * ((i + 1) / 6) ** 1.6)}" stroke="${light}" stroke-width="1.5" opacity=".4"/>`);
  return `${stars(rand, w, horizon * 0.8, 16)}${sun}${cuts.join('')}${floor}${rays.join('')}${rungs.join('')}`;
}

const MOTIFS: Record<Motif, (rand: Rng, w: number, h: number, light: string) => string> = { aurora, harbor, city, dunes, forest, orbit, waves, grid };

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The title in lines of at most `max` characters. */
export function titleLines(title: string, max: number): string[] {
  const lines: string[] = [];
  for (const word of title.split(/\s+/)) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

function lettering(title: string, w: number, h: number, serif: boolean): string {
  const lines = titleLines(title.toUpperCase(), 11);
  const size = w * (lines.length > 2 ? 0.105 : 0.125);
  const family = serif ? "Georgia,'Times New Roman',serif" : "'Arial Black','Helvetica Neue',Arial,sans-serif";
  const top = h * 0.93 - size * 1.05 * (lines.length - 1);
  const tspans = lines.map((line, i) => `<tspan x="${r1(w / 2)}" y="${r1(top + i * size * 1.05)}">${escapeXml(line)}</tspan>`).join('');
  return `<text text-anchor="middle" font-family="${family}" font-weight="800" font-size="${r1(size)}" letter-spacing="1" fill="#fff">${tspans}</text>`;
}

/** The SVG text of the art at `w` by `h`. With `title`, the lower part carries the lettered title. */
export function artSvg(spec: ArtSpec, w: number, h: number, title?: string): string {
  const rand = rng(spec.seed);
  const [top, bottom, light] = spec.colors;
  const shade = title === undefined ? '' : `<rect width="${w}" height="${h}" fill="url(#s)"/>${lettering(title, w, h, spec.seed % 2 === 0)}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">`,
    `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`,
    `<radialGradient id="g" cx="${(0.2 + rand() * 0.6).toFixed(2)}" cy=".3" r=".7"><stop offset="0" stop-color="${light}" stop-opacity=".45"/><stop offset="1" stop-color="${light}" stop-opacity="0"/></radialGradient>`,
    `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset=".45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".85"/></linearGradient></defs>`,
    `<rect width="${w}" height="${h}" fill="url(#b)"/><rect width="${w}" height="${h}" fill="url(#g)"/>`,
    MOTIFS[spec.motif](rand, w, h, light),
    shade,
    '</svg>',
  ].join('');
}

/** `svg` as an image URL. */
export function svgUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
