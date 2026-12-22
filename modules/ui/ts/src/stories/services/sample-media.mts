// The pictures and the navigation data of the client stories. A picture is an SVG in a data URL, so
// a story loads nothing from the network.

/** The sky, the sun, the far hill and the near hill of each picture. */
const SCENES = [
  ['#7cc4ea', '#fff3c4', '#5b8fb0', '#2f5d62'],
  ['#f2a65a', '#fff0d9', '#b5525c', '#5c2a4d'],
  ['#8d86c9', '#fbe3f0', '#54478c', '#2c2a4a'],
  ['#a7d7c5', '#ffffff', '#5fa777', '#2d6a4f'],
  ['#f7c9c9', '#ffffff', '#c97b84', '#74404a'],
] as const;

/** The title of each picture. */
export const SCENE_NAMES = ['Lake at noon', 'Desert at dusk', 'Hills at night', 'Forest in spring', 'Valley at dawn'] as const;

/** The picture `index` at `width` by `height` pixels. The numbers wrap, so any count of pictures works. */
export function scene(index: number, width = 1280, height = 720): string {
  const [sky, sun, far, near] = SCENES[index % SCENES.length] ?? SCENES[0];
  const x = (n: number): number => Math.round(width * n);
  const y = (n: number): number => Math.round(height * n);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="${sky}"/>`,
    `<circle cx="${x(0.7)}" cy="${y(0.32)}" r="${Math.round(Math.min(width, height) * 0.11)}" fill="${sun}"/>`,
    `<path d="M0 ${y(0.62)}L${x(0.28)} ${y(0.38)}L${x(0.52)} ${y(0.64)}L${x(0.78)} ${y(0.46)}L${width} ${y(0.66)}V${height}H0Z" fill="${far}"/>`,
    `<path d="M0 ${y(0.8)}Q${x(0.3)} ${y(0.62)} ${x(0.58)} ${y(0.8)}T${width} ${y(0.76)}V${height}H0Z" fill="${near}"/>`,
    '</svg>',
  ].join('');
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** An item of the bottom navigation as the panel edits it. The story adds the icon that `id` names. */
export interface NavEntry {
  id: string;
  label: string;
  badge?: number | 'dot';
  badgeLabel?: string;
  disabled?: boolean;
}

export const NAV_ENTRIES: NavEntry[] = [
  { id: 'home', label: 'Home' },
  { id: 'search', label: 'Search' },
  { id: 'alerts', label: 'Alerts', badge: 3, badgeLabel: '3 new alerts' },
  { id: 'saved', label: 'Saved' },
  { id: 'profile', label: 'Profile', badge: 'dot', badgeLabel: 'New message' },
];
