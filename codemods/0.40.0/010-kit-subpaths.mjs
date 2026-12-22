// 0.40.0 moves the exports with a heavy dependency out of the root of `ui` and `console`, so a
// bundle that draws no chart, board, QR code or colour scheme loads none of that code. This codemod moves
// each named import and re-export of a moved name to its subpath, such as `StackedBars` to
// `@launchwrighthq/console/react/charts`. A statement that also names other exports splits in two.
// A namespace import that reads a moved name is reported for a manual edit. It is safe to run twice.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const CHARTS = [
  'axisTicks',
  'CHART_COLORS',
  'ChartFrame',
  'ChartFrameProps',
  'ChartLine',
  'ChartMark',
  'ChartRow',
  'ChartSeries',
  'ChartSpan',
  'fillSpan',
  'FUNNEL_MIN_EDGE',
  'FUNNEL_VERTICAL_BELOW',
  'FUNNEL_ZERO_EDGE',
  'FunnelChart',
  'FunnelChartProps',
  'funnelNarrows',
  'funnelSegment',
  'FunnelShape',
  'funnelShapes',
  'FunnelStep',
  'Sparkline',
  'SparklineProps',
  'StackedBars',
  'StackedBarsProps',
  'tickText',
  'TimeFormat',
  'TimeSeries',
  'TimeSeriesProps',
  'timeText',
  'TooltipNote',
  'ValueFormat',
];
const BOARD = ['WidgetBoard'];
const QR = ['QrCode', 'QrCodeProps', 'QrLevel', 'QrShape', 'qrShape'];
const THEME = ['buildTokens', 'COLOR_ROLES', 'DEFAULT_SCALE', 'defineTheme', 'isTheme', 'mergeScale', 'NEUTRALS', 'renderCss', 'tailwindTheme', 'themeCss', 'themeProvider', 'VARIANTS'];

/** The moved names of each import path, with the new path of each name. */
const MOVES = {
  '@launchwrighthq/console/react': new Map([...CHARTS.map((n) => [n, '@launchwrighthq/console/react/charts']), ...BOARD.map((n) => [n, '@launchwrighthq/console/react/board'])]),
  '@launchwrighthq/ui/react': new Map(QR.map((n) => [n, '@launchwrighthq/ui/react/qr'])),
  '@launchwrighthq/ui/solid': new Map(QR.map((n) => [n, '@launchwrighthq/ui/solid/qr'])),
  '@launchwrighthq/ui': new Map([...THEME.map((n) => [n, '@launchwrighthq/ui/theme']), ...['QrLevel', 'QrShape', 'qrShape'].map((n) => [n, '@launchwrighthq/ui/qr'])]),
};

const SOURCE = /\.(mts|cts|ts|tsx|mjs|cjs|js|jsx)$/;
const SKIP = new Set(['node_modules', 'dist', 'coverage']);
const ROOTS = Object.keys(MOVES)
  .map((m) => m.replaceAll('/', '\\/'))
  .join('|');
const NAMED = new RegExp(`^([ \\t]*)(import|export)(\\s+type)?\\s*\\{([^}]*)\\}\\s*from\\s*(['"])(${ROOTS})\\5(;?)`, 'gm');
const NAMESPACE = new RegExp(`import\\s+\\*\\s+as\\s+(\\w+)\\s+from\\s+['"](${ROOTS})['"]`, 'g');

function sourceFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (SOURCE.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(path);
  }
  return out.sort();
}

/** The exported name of one specifier: `type X as Y` gives `X`. */
function nameOf(spec) {
  return spec
    .replace(/^type\s+/, '')
    .split(/\s+as\s+/)[0]
    .trim();
}

/** The text with each named statement of a moved name rewritten, and the count of statements. */
export function moveImports(text) {
  let count = 0;
  const next = text.replace(NAMED, (whole, indent, keyword, type, list, quote, from, semi) => {
    const specs = list
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '');
    const byPath = new Map();
    for (const spec of specs) {
      const path = MOVES[from].get(nameOf(spec)) ?? from;
      byPath.set(path, [...(byPath.get(path) ?? []), spec]);
    }
    if ([...byPath.keys()].every((path) => path === from)) return whole;
    count += 1;
    const paths = [...byPath.keys()].sort((a, b) => (a === from ? -1 : b === from ? 1 : a < b ? -1 : 1));
    return paths.map((path) => `${indent}${keyword}${type ?? ''} { ${byPath.get(path).join(', ')} } from ${quote}${path}${quote}${semi}`).join('\n');
  });
  return { text: next, count };
}

/** The moved names that a namespace import reads, such as `kit.QrCode`. */
function namespaceReads(text) {
  const out = [];
  for (const [, name, from] of text.matchAll(NAMESPACE)) {
    for (const [moved, to] of MOVES[from]) if (new RegExp(`\\b${name}\\.${moved}\\b`).test(text)) out.push({ read: `${name}.${moved}`, to });
  }
  return out;
}

/** @param {{ root: string, from: string, to: string, out: (line: string) => void }} ctx */
export default async function kitSubpaths(ctx) {
  const say = (line) => ctx.out(`0.40.0 kit subpaths: ${line}`);
  for (const file of sourceFiles(ctx.root)) {
    const text = readFileSync(file, 'utf8');
    if (!Object.keys(MOVES).some((m) => text.includes(m))) continue;
    const rel = relative(ctx.root, file);
    const { text: next, count } = moveImports(text);
    if (count > 0) {
      writeFileSync(file, next);
      say(`moved the names of ${count} statement${count === 1 ? '' : 's'} in ${rel}`);
    }
    for (const { read, to } of namespaceReads(next)) say(`${rel} reads ${read}: import it from ${to} by hand`);
  }
}
