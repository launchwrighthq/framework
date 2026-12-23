// The messages between the Lab app and a Kit frame, the Kit URLs and the code view of a story.
// Browser-safe: the Lab app and the frame runtime both load this file.
import type { Control, StoryEntry } from '@launchwrighthq/ui/stories';

export const KIT_SOURCE = 'lw-kit';
/** The page of a Kit frame, under the base of its app server. */
export const KIT_PAGE = '~kit';
/** The file of the Kit frame in a static build. A dev server serves it too. */
export const KIT_INDEX = `${KIT_PAGE}/index.html`;

export type UiKitName = 'solid' | 'react';

/** One app server that renders stories: its kit and the base of its frames. */
export interface KitApp {
  kit: UiKitName;
  base: string;
  /** The Vite config, relative to the project. */
  config: string;
}

export type FrameMessage =
  | { source: typeof KIT_SOURCE; type: 'catalogue'; kit: UiKitName; stories: StoryEntry[]; faults: string[] }
  | { source: typeof KIT_SOURCE; type: 'rendered'; story: string }
  | { source: typeof KIT_SOURCE; type: 'action'; story: string; name: string; args: string }
  | { source: typeof KIT_SOURCE; type: 'error'; message: string }
  | { source: typeof KIT_SOURCE; type: 'open'; story: string }
  | { source: typeof KIT_SOURCE; type: 'height'; px: number };

export type AppMessage = { source: typeof KIT_SOURCE; type: 'render'; story: string; props: Record<string, unknown> };

export function isFrameMessage(data: unknown): data is FrameMessage {
  return typeof data === 'object' && data !== null && (data as { source?: unknown }).source === KIT_SOURCE && typeof (data as { type?: unknown }).type === 'string';
}

export function isAppMessage(data: unknown): data is AppMessage {
  return isFrameMessage(data) && (data as { type: string }).type === 'render';
}

/** What a Kit URL of the Lab app names. */
export interface KitLocation {
  kit: UiKitName | undefined;
  story: string | undefined;
  preset: string | undefined;
  /** The props that differ from the preset. */
  props: Record<string, unknown>;
  /** The frame switchers: `device`, `platform`, `theme`, `locale`. An absent key takes its default. */
  view: Record<string, string>;
}

/** The query keys of the frame switchers of the Kit screen. */
export const VIEW_KEYS = ['device', 'platform', 'theme', 'locale'] as const;
/** The device that fills the preview box at its own size, with no scale. */
export const CANVAS_DEVICE = 'canvas';

function propsOf(raw: string | null): Record<string, unknown> {
  if (raw === null || raw === '') return {};
  const value: unknown = JSON.parse(raw);
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Reads `/lab/kit/<kit>/<story>?preset=<name>&props=<json>&theme=dark`. A broken `props` gives no props. */
export function parseKitLocation(pathname: string, search: string): KitLocation | undefined {
  const parts = pathname.replace(/\/+$/, '').split('/').slice(1);
  if (parts[0] !== 'lab' || parts[1] !== 'kit') return undefined;
  const q = new URLSearchParams(search);
  const kit = parts[2] === 'solid' || parts[2] === 'react' ? parts[2] : undefined;
  let props: Record<string, unknown> = {};
  try {
    props = propsOf(q.get('props'));
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
  }
  const view: Record<string, string> = {};
  for (const key of VIEW_KEYS) {
    const value = q.get(key);
    if (value !== null && value !== '') view[key] = value;
  }
  return { kit, story: parts[3] !== undefined ? decodeURIComponent(parts[3]) : undefined, preset: q.get('preset') ?? undefined, props, view };
}

export function kitHref(loc: Partial<KitLocation>): string {
  let path = '/lab/kit/';
  if (loc.kit !== undefined) path += `${loc.kit}/`;
  if (loc.kit !== undefined && loc.story !== undefined) path += encodeURIComponent(loc.story);
  const q = new URLSearchParams();
  if (loc.preset !== undefined) q.set('preset', loc.preset);
  if (loc.props !== undefined && Object.keys(loc.props).length > 0) q.set('props', JSON.stringify(loc.props));
  for (const key of VIEW_KEYS) {
    const value = loc.view?.[key];
    if (value !== undefined && value !== '') q.set(key, value);
  }
  const query = q.toString();
  return query === '' ? path : `${path}?${query}`;
}

/** The props of `props` whose value differs from `base`. */
export function changedProps(base: Record<string, unknown>, props: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) if (JSON.stringify(value) !== JSON.stringify(base[key])) out[key] = value;
  return out;
}

/** The URL of a Kit frame: the switcher values and the first story and props in its query. */
export function kitFrameUrl(app: KitApp, switches: Record<string, string>, story: string, props: Record<string, unknown>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(switches)) if (value !== '') q.set(key, value);
  q.set('story', story);
  q.set('props', JSON.stringify(props));
  return `${app.base}${KIT_PAGE}?${q.toString()}`;
}

/** The URL of a gallery frame: `group:<name>` or `story:<id>`, with the switcher values. */
export function kitGalleryUrl(app: KitApp, switches: Record<string, string>, gallery: string): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(switches)) if (value !== '') q.set(key, value);
  q.set('gallery', gallery);
  return `${app.base}${KIT_PAGE}?${q.toString()}`;
}

/** The query of a static Kit frame: one story at a preset, or a gallery. */
export type KitPageQuery = ({ story: string; preset?: string } | { gallery: string }) & { theme?: 'light' | 'dark' };

/**
 * The URL of a Kit frame of a static build under `base`, such as
 * `/framework/kit/react/~kit/index.html?story=button&preset=danger&theme=dark`.
 */
export function kitPageUrl(base: string, query: KitPageQuery): string {
  const q = new URLSearchParams();
  if ('gallery' in query) q.set('gallery', query.gallery);
  else {
    q.set('story', query.story);
    if (query.preset !== undefined) q.set('preset', query.preset);
  }
  if (query.theme !== undefined) q.set('theme', query.theme);
  return `${base.endsWith('/') ? base : `${base}/`}${KIT_INDEX}?${q.toString()}`;
}

function attr(key: string, value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (value === true) return key;
  if (typeof value === 'string') return /["{}<>]/.test(value) ? `${key}={${JSON.stringify(value)}}` : `${key}="${value}"`;
  return `${key}={${JSON.stringify(value)}}`;
}

/** True for a value that the code view leaves out: false, empty text, an empty list, null or nothing. */
function unset(value: unknown): boolean {
  return value === undefined || value === null || value === false || value === '' || (Array.isArray(value) && value.length === 0);
}

/** The JSX of `name` with each set prop of `props`. A callback, an unset value and a control of the sample are left out. */
export function storyCode(name: string, props: Record<string, unknown>, controls: Record<string, Control>): string {
  const lines: string[] = [];
  const children = typeof props.children === 'string' && props.children !== '' ? props.children : undefined;
  for (const [key, control] of Object.entries(controls)) {
    if (control.kind === 'action' || control.sample === true || (key === 'children' && children !== undefined)) continue;
    const value = props[key];
    if (unset(value)) continue;
    const line = attr(key, value);
    if (line !== undefined) lines.push(line);
  }
  const open = lines.length === 0 ? `<${name}` : lines.join(' ').length <= 60 ? `<${name} ${lines.join(' ')}` : `<${name}\n${lines.map((l) => `  ${l}`).join('\n')}\n`;
  return children === undefined ? `${open} />` : `${open}>${children}</${name}>`;
}
