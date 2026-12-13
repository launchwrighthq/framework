// Section tabs and the optional tab segment of console pages. Pages
// with one `section` share a tab bar, and a path that ends in `/:name?` answers with and without
// its last segment. `sectionPages` turns such entries into plain entries for `buildRouteTable`.
import { Tabs } from '@launchwrighthq/ui/react';
import type { ComponentType, ReactNode } from 'react';
import { useConsole } from './context.tsx';
import type { ConsolePageMeta, ConsoleTab, PageEntry } from './page.mts';
import { useNavigate, useParams } from './router.tsx';

/** One tab of a section bar: the page path without its optional segment. */
export interface SectionTab {
  readonly path: string;
  readonly label: string;
  readonly order: number;
  readonly permission: string | null;
}

const OPTIONAL = /\/:([a-zA-Z][a-zA-Z0-9]*)\?$/;

/** The path without its optional last segment, and the name of that segment (or null). */
export function splitOptional(path: string): { base: string; segment: string | null } {
  const match = OPTIONAL.exec(path);
  if (match === null) return { base: path, segment: null };
  const base = path.slice(0, match.index);
  return { base: base === '' ? '/' : base, segment: match[1] as string };
}

/** The metas that `sectionPages` gave. They keep `section` for the active sidebar entry, and frame nothing again. */
const PLAIN = new WeakSet<ConsolePageMeta>();

/**
 * The section and the tab of a page, or null. Throws when only one of the two is set: a meta that
 * did not come from `consolePage` can still hold one. A meta that `sectionPages` gave has none.
 */
export function sectionOf(meta: ConsolePageMeta): { section: string; tab: ConsoleTab } | null {
  if (PLAIN.has(meta)) return null;
  const { section, tab } = meta;
  if (section === undefined && tab === undefined) return null;
  if (section === undefined || tab === undefined || section === '' || tab.label === '') {
    throw new Error(`Console page ${meta.path}: give both "section" and "tab", with a non-empty section and tab label.`);
  }
  return { section, tab };
}

/** The tabs of each section, in bar order (order, then label). Throws for two tabs on one path. */
export function sectionTabs(entries: readonly PageEntry[]): Map<string, SectionTab[]> {
  const bars = new Map<string, SectionTab[]>();
  for (const { page } of entries) {
    const found = sectionOf(page.meta);
    if (found === null) continue;
    const tab: SectionTab = { path: splitOptional(page.meta.path).base, label: found.tab.label, order: found.tab.order ?? 100, permission: page.meta.permission };
    const bar = bars.get(found.section) ?? [];
    if (bar.some((t) => t.path === tab.path)) throw new Error(`Console section "${found.section}" has two tabs on ${tab.path}.`);
    bars.set(found.section, [...bar, tab]);
  }
  for (const bar of bars.values()) bar.sort((a, b) => a.order - b.order || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return bars;
}

/** `pattern` with each `:name` replaced by its value in `params`. */
export function fillPath(pattern: string, params: Readonly<Record<string, string>>): string {
  return pattern.replace(/:([a-zA-Z][a-zA-Z0-9]*)/g, (all, name: string) => (params[name] === undefined ? all : encodeURIComponent(params[name])));
}

function sectionFrame(section: string, own: string, bar: readonly SectionTab[], Page: ComponentType): ComponentType {
  function SectionFrame(): ReactNode {
    const { can, t } = useConsole();
    const params = useParams();
    const navigate = useNavigate();
    const items = bar
      .filter((tab) => tab.path === own || can(tab.permission))
      .map((tab) => ({ id: tab.path, label: t(tab.label), content: tab.path === own ? () => <Page /> : () => null }));
    return <Tabs className="lw-console-section-tabs" label={t(section)} value={own} onChange={(path) => void navigate(fillPath(path, params))} items={items} />;
  }
  SectionFrame.displayName = `SectionFrame(${own})`;
  return SectionFrame;
}

type MetaFields = { -readonly [K in keyof ConsolePageMeta]: ConsolePageMeta[K] };

/** The meta with `path`, and without `tab`: the frame already holds it. `section` stays for the active sidebar entry. */
function plainMeta(meta: ConsolePageMeta, path: string, nav: boolean): ConsolePageMeta {
  const out: MetaFields = { ...meta, path };
  delete out.tab;
  if (!nav) {
    delete out.nav;
    delete out.navTabs;
  }
  const plain = Object.freeze(out);
  PLAIN.add(plain);
  return plain;
}

/**
 * Gives plain entries: a page in a section renders inside the section tab bar, and a page whose
 * path ends in `/:name?` becomes two entries, one without the segment and one with `/:name`.
 * The entry without the segment keeps the sidebar entry; the other has none. The entries it gives
 * hold no `tab` or optional segment and frame nothing again, so a second call changes nothing.
 */
export function sectionPages(entries: readonly PageEntry[]): PageEntry[] {
  const bars = sectionTabs(entries);
  return entries.flatMap((entry) => {
    const { meta } = entry.page;
    if (PLAIN.has(meta)) return [entry];
    const found = sectionOf(meta);
    const { base, segment } = splitOptional(meta.path);
    if (segment === null && found === null) return [entry];
    const component = found === null ? entry.page.default : sectionFrame(found.section, base, bars.get(found.section) ?? [], entry.page.default);
    const first: PageEntry = { ...entry, page: { meta: plainMeta(meta, base, true), default: component } };
    if (segment === null) return [first];
    const tabPath = `${base === '/' ? '' : base}/:${segment}`;
    return [first, { ...entry, page: { meta: plainMeta(meta, tabPath, false), default: component } }];
  });
}
