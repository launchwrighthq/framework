// The pure rules of the Kit screen: one nav entry per story id across both kits, the group order,
// the search, and the kit that a story opens in.
import { STORY_GROUPS, type StoryEntry } from '@launchwrighthq/ui/stories';
import type { UiKitName } from '../../../services/kit-protocol.mts';

/** The stories of each kit, as each Kit frame sent them. */
export type Catalogues = Partial<Record<UiKitName, { stories: StoryEntry[]; faults: string[] }>>;

export interface NavEntry {
  id: string;
  title: string;
  group: string;
  /** The kits that have a story of this id, Solid first. */
  kits: UiKitName[];
}

export interface NavGroup {
  name: string;
  entries: NavEntry[];
}

export const KIT_ORDER: readonly UiKitName[] = ['solid', 'react'];

export const KIT_LABELS: Record<UiKitName, string> = { solid: 'Solid', react: 'React' };

/** The line for the stories of a kit that no app of the project builds. It names the config key to set. */
export function noAppLine(kit: UiKitName): { title: string; body: string } {
  const label = KIT_LABELS[kit];
  return { title: `No app of this project builds with ${label}`, body: `The ${label} stories need a ${label} app. Add the Vite config of a ${label} app to lab.apps.` };
}

/** The kits of `KIT_ORDER` that no app renders, when at least one app renders a kit. */
export function kitsWithoutApp(apps: Partial<Record<UiKitName, unknown>>): UiKitName[] {
  if (Object.keys(apps).length === 0) return [];
  return KIT_ORDER.filter((kit) => apps[kit] === undefined);
}

/** One entry per story id, with every kit that has it. */
export function navEntries(catalogues: Catalogues): NavEntry[] {
  const byId = new Map<string, NavEntry>();
  for (const kit of KIT_ORDER) {
    for (const story of catalogues[kit]?.stories ?? []) {
      const entry = byId.get(story.id);
      if (entry === undefined) byId.set(story.id, { id: story.id, title: story.title, group: story.group, kits: [kit] });
      else entry.kits.push(kit);
    }
  }
  return [...byId.values()];
}

/** The groups of `entries` whose title or group holds `search`: the kit groups first, then the others by name. */
export function navGroups(entries: readonly NavEntry[], search = ''): NavGroup[] {
  const needle = search.trim().toLowerCase();
  const shown = needle === '' ? entries : entries.filter((e) => e.title.toLowerCase().includes(needle) || e.group.toLowerCase().includes(needle) || e.id.includes(needle));
  const names = [...new Set(shown.map((e) => e.group))];
  const rank = (name: string): number => {
    const i = (STORY_GROUPS as readonly string[]).indexOf(name);
    return i === -1 ? STORY_GROUPS.length : i;
  };
  names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return names.map((name) => ({ name, entries: shown.filter((e) => e.group === name).sort((a, b) => a.title.localeCompare(b.title)) }));
}

/** The kit a story opens in: the asked kit when it has the story, else the first kit that has it. */
export function kitFor(entry: Pick<NavEntry, 'kits'>, asked: UiKitName | undefined): UiKitName | undefined {
  return asked !== undefined && entry.kits.includes(asked) ? asked : entry.kits[0];
}

/** The story `id` of `kit`, or undefined. */
export function storyOf(catalogues: Catalogues, kit: UiKitName | undefined, id: string | undefined): StoryEntry | undefined {
  if (kit === undefined || id === undefined) return undefined;
  return catalogues[kit]?.stories.find((s) => s.id === id);
}
