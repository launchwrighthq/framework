// The brand book `docs/brand/<slug>.md` and its rendered page. The prose is
// the agent's and the designer's. The blocks between `lw-brand` markers come from `brand.json`:
// `lw brand build` rewrites them, and `lw brand check` fails while one is stale.
import { escapeHtml, LaunchwrightError } from '@launchwrighthq/kernel';
import { CONTRAST_PAIRS, contrastRatio, MIN_RATIO, type ColorRole, type ThemeTokens } from '@launchwrighthq/ui';
import type { Brand } from '../../services/brand-json.mts';
import type { Brief } from './brief.mts';

const BLOCKS = ['palette', 'type', 'logo'] as const;
type Block = (typeof BLOCKS)[number];

const start = (b: Block) => `<!-- lw-brand:${b}:start -->`;
const end = (b: Block) => `<!-- lw-brand:${b}:end -->`;

/** The roles that the palette table lists. */
const PALETTE_ROLES: ColorRole[] = [
  'primary',
  'on-primary',
  'primary-container',
  'on-primary-container',
  'secondary',
  'tertiary',
  'surface',
  'surface-container',
  'on-surface',
  'on-surface-variant',
  'outline',
  'error',
  'success',
  'warning',
  'danger',
  'info',
];

const ratio = (r: number) => `${r.toFixed(2)}:1`;

function paletteBlock(brand: Brand, tokens: ThemeTokens): string[] {
  const lines = [
    `Seed \`${brand.colors.seed.toLowerCase()}\`, variant \`${brand.colors.variant}\`${brand.colors.background ? `, ground \`${brand.colors.background.toLowerCase()}\`` : ''}. The \`ui\` token pipeline makes every role from the seed.`,
    '',
    '| Role | Light | Dark |',
    '|---|---|---|',
    ...PALETTE_ROLES.map((r) => `| \`${r}\` | \`${tokens.light[r]}\` | \`${tokens.dark[r]}\` |`),
    '',
    'Contrast pairs (WCAG 2.2: text 4.5:1, a non-text part 3:1):',
    '',
    '| Foreground on background | Light | Dark | Minimum |',
    '|---|---|---|---|',
    ...CONTRAST_PAIRS.map(
      (p) =>
        `| \`${p.fg}\` on \`${p.bg}\` | ${ratio(contrastRatio(tokens.light[p.fg], tokens.light[p.bg]))} | ${ratio(contrastRatio(tokens.dark[p.fg], tokens.dark[p.bg]))} | ${MIN_RATIO[p.kind]}:1 |`,
    ),
  ];
  return lines;
}

function typeBlock(brand: Brand): string[] {
  const fonts = brand.fonts ?? [];
  if (fonts.length === 0) return ['`brand.json` names no face. Add each face to `fonts/` with its licence, and to `fonts` in `brand.json`.'];
  return ['| Role | Family | File | Licence |', '|---|---|---|---|', ...fonts.map((f) => `| ${f.role} | ${f.family} | \`${f.file}\` | \`${f.licence}\` |`)];
}

function logoBlock(slug: string): string[] {
  return [
    '| File | Ink | Put it on |',
    '|---|---|---|',
    `| \`brand/${slug}/logo-light.svg\` | light | dark grounds |`,
    `| \`brand/${slug}/logo-dark.svg\` | dark | light grounds |`,
    `| \`brand/${slug}/mark.svg\` | the mark alone | places where the name is already on screen |`,
    `| \`brand/${slug}/logo-square.svg\` | the mark on its own tile | app icons, avatars, a browser tab |`,
  ];
}

function blockLines(block: Block, slug: string, brand: Brand, tokens: ThemeTokens): string[] {
  if (block === 'palette') return paletteBlock(brand, tokens);
  if (block === 'type') return typeBlock(brand);
  return logoBlock(slug);
}

function wrap(block: Block, lines: string[]): string {
  return [start(block), ...lines, end(block)].join('\n');
}

const fill = (step: string) => `<!-- fill: ${step} -->`;

/** A new brand book. Without a brief, each prose section holds a `fill` marker for the agent. */
export function bookMarkdown(slug: string, brand: Brand, tokens: ThemeTokens, brief?: Brief): string {
  const voice = brief
    ? [
        brief.positioning,
        '',
        '| Trait | It means | It does not mean |',
        '|---|---|---|',
        ...brief.voice.traits.map((t) => `| ${t.trait} | ${t.means} | ${t.notThat} |`),
        '',
        `The brand must mean: ${brief.mustMean.join(', ')}.`,
        ...(brief.mustNotMean.length > 0 ? [`It must never mean: ${brief.mustNotMean.join(', ')}.`] : []),
      ]
    : [fill('lw-brand step 2, the positioning sentence and three to five voice traits')];
  const typeWhy = brief ? [`Display: ${brief.type.display}. Text: ${brief.type.text}.${brief.type.why ? ` ${brief.type.why}` : ''}`] : [fill('lw-brand step 3, the type pairing and why')];
  const logoWhy = brief?.logo ? [`Direction: ${brief.logo.direction}.${brief.logo.why ? ` ${brief.logo.why}` : ''}`] : [fill('lw-brand step 4, the chosen logo direction and why')];
  const pairs = brief ? Math.max(brief.voice.weSay.length, brief.voice.weAvoid.length) : 0;
  const doDont = brief
    ? [
        '| Do | Do not |',
        '|---|---|',
        ...Array.from({ length: pairs }, (_, i) => `| ${brief.voice.weSay[i] ?? ''} | ${brief.voice.weAvoid[i] ?? ''} |`),
        '| Use `primary` for the one main action of a view. | Colour a heading or a body line with `primary`. |',
        '| Put the light-ink logo on a dark ground and the dark-ink logo on a light ground. | Recolour, stretch, outline or add a shadow to a logo file. |',
        '| Use the mark or the square logo below 18 px of lockup height. | Set the name in a font as a stand-in for the logo. |',
      ]
    : [fill('lw-brand step 6, do and do not pairs, one line each')];
  const lines = [
    `# ${brand.name} brand book`,
    '',
    `<!-- Written by lw brand book ${slug}. Edit the prose. lw brand build rewrites each lw-brand block from brand/${slug}/brand.json. -->`,
    '',
    '## Voice',
    '',
    ...voice,
    '',
    '## Palette',
    '',
    wrap('palette', paletteBlock(brand, tokens)),
    '',
    'Colour jobs: `primary` marks the one main action and the selected state. A heading and a body line stay `on-surface`. `error` is for errors only.',
    '',
    '## Type',
    '',
    ...typeWhy,
    '',
    wrap('type', typeBlock(brand)),
    '',
    '## Logo use',
    '',
    ...logoWhy,
    '',
    wrap('logo', logoBlock(slug)),
    '',
    'The suffix of a logo file names its ink, not its ground: `logo-light.svg` has light ink, so it goes on a dark ground.',
    'Keep a clear space of half the logo height on each side. Below 18 px of lockup height, use `mark.svg` or `logo-square.svg`.',
    'The maskable icon keeps the mark inside the centre circle of 80 % of the side; `lw brand build` scales it there.',
    '',
    '## Do and do not',
    '',
    ...doDont,
    '',
  ];
  return lines.join('\n');
}

/**
 * `md` with each `lw-brand` block rewritten from `brand.json`. Throws LaunchwrightError
 * `brand.book.block` when a block marker is missing or out of order.
 */
export function refreshBook(md: string, file: string, slug: string, brand: Brand, tokens: ThemeTokens): string {
  let out = md;
  for (const block of BLOCKS) {
    const a = out.indexOf(start(block));
    const b = out.indexOf(end(block));
    if (a === -1 || b === -1 || b < a) {
      throw new LaunchwrightError('brand.book.block', `${file}: the ${block} block (${start(block)} ... ${end(block)}) is missing; write the book again with lw brand book ${slug} --force`, {
        context: { file, block },
      });
    }
    out = out.slice(0, a) + wrap(block, blockLines(block, slug, brand, tokens)) + out.slice(b + end(block).length);
  }
  return out;
}

function inline(s: string): string {
  return escapeHtml(s)
    .replace(/`(#[0-9a-fA-F]{6})`/g, '<code><span class="sw" style="background:$1"></span>$1</code>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

/** The rendered page of a brand book: the Markdown subset that `bookMarkdown` writes, as HTML. */
export function bookHtml(md: string, title: string): string {
  const body: string[] = [];
  const lines = md.replace(/<!--[\s\S]*?-->/g, '').split('\n');
  let para: string[] = [];
  const flush = () => {
    if (para.length > 0) body.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const heading = /^(#{1,4}) (.*)$/.exec(line);
    if (heading) {
      flush();
      const level = (heading[1] ?? '#').length;
      body.push(`<h${level}>${inline(heading[2] ?? '')}</h${level}>`);
    } else if (line.startsWith('|') && /^\|[\s:|-]+\|$/.test((lines[i + 1] ?? '').trim())) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').startsWith('|')) rows.push(cells(lines[i++] ?? ''));
      i -= 1;
      body.push(
        `<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`,
      );
    } else if (/^- /.test(line)) {
      flush();
      const items: string[] = [];
      while (i < lines.length && /^- /.test(lines[i] ?? '')) items.push((lines[i++] ?? '').slice(2));
      i -= 1;
      body.push(`<ul>${items.map((it) => `<li>${inline(it)}</li>`).join('')}</ul>`);
    } else if (line.trim() === '') {
      flush();
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    '<style>',
    ':root{color-scheme:light dark;--bg:#ffffff;--fg:#1b1b1f;--line:#d0d0d7}',
    '@media (prefers-color-scheme:dark){:root{--bg:#131316;--fg:#e4e2e6;--line:#45464f}}',
    'body{margin:0 auto;max-width:960px;padding:24px 16px;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}',
    'table{border-collapse:collapse;width:100%;margin:12px 0;display:block;overflow-x:auto}',
    'th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}',
    '.sw{display:inline-block;width:12px;height:12px;margin-right:6px;border:1px solid var(--line);vertical-align:-1px}',
    '</style>',
    '</head>',
    '<body>',
    ...body,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
