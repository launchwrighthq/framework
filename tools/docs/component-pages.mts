// Renders the component pages of the docs site from the story catalogue of each kit: one page per
// story, the overview with a live gallery per group, and the sidebar of `/components/`.
import { kebab } from '@launchwrighthq/kernel/text';
import type { Control } from '../../modules/ui/ts/src/stories/index.mts';
import { STORY_GROUPS } from '../../modules/ui/ts/src/stories/index.mts';
import { storyCode } from '../../modules/lab/ts/src/services/kit-protocol.mts';
import type { StoryCatalogueEntry } from '../../modules/lab/ts/src/services/story-catalogue.mts';
import { componentLink, type DocsKit } from './component-paths.mts';
import { escapeTags, page, type SidebarItem, table } from './render.mts';
import { DOCS_BASE } from './site-url.mts';

export const REPO_BLOB = 'https://github.com/launchwrighthq/framework/blob/main/';

/** The stories of one kit, and the repository path of the component file of each story id. */
export interface KitCatalogue {
  kit: DocsKit;
  entries: StoryCatalogueEntry[];
  sources: ReadonlyMap<string, string>;
}

const DEFAULT_SECTION = 'default';

/** The groups of `entries`: the kit groups in their order, then the other groups as they come. */
export function groupOrder(entries: readonly Pick<StoryCatalogueEntry, 'group'>[]): string[] {
  const present = [...new Set(entries.map((entry) => entry.group))];
  const known = STORY_GROUPS.filter((group) => present.includes(group));
  return [...known, ...present.filter((group) => !(known as string[]).includes(group))];
}

function attrValue(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function heading(name: string): string {
  const words = name.replace(/[-_]+/g, ' ');
  return words.slice(0, 1).toUpperCase() + words.slice(1);
}

function controlType(control: Control): string {
  if (control.type !== undefined) return control.type;
  switch (control.kind) {
    case 'select':
      return control.options.map((option) => `'${option}'`).join(' | ');
    case 'multi':
      return `Array<${control.options.map((option) => `'${option}'`).join(' | ')}>`;
    case 'action':
      return 'function';
    case 'json':
      return 'unknown';
    case 'number':
    case 'boolean':
      return control.kind;
    default:
      return 'string';
  }
}

function propsTable(entry: StoryCatalogueEntry): string[] {
  const props = Object.entries(entry.controls).filter(([, control]) => control.sample !== true);
  const rows = props.map(([name, control]) => [
    `\`${name}\``,
    `\`${controlType(control)}\``,
    control.kind === 'action' ? '' : `\`${JSON.stringify(control.default)}\``,
    control.about ?? '',
  ]);
  return rows.length === 0 ? ['The component takes no props in its story.'] : table(['Name', 'Type', 'Default', 'Description'], rows);
}

function exampleBlock(kit: KitCatalogue['kit'], entry: StoryCatalogueEntry, preset: string | undefined): string[] {
  const attrs = [`kit="${kit.kit}"`, `story="${attrValue(entry.id)}"`];
  if (preset !== undefined) attrs.push(`preset="${attrValue(preset)}"`);
  if (entry.layout === 'fill') attrs.push('layout="fill"');
  const props = { ...entry.defaults, ...(preset === undefined ? {} : entry.presets[preset]) };
  const code = storyCode(entry.name, props, entry.controls);
  const imports = entry.from === undefined ? [] : [`import { ${entry.name} } from '${entry.from}';`, ''];
  return [`### ${heading(preset ?? DEFAULT_SECTION)}`, '', `<KitExample ${attrs.join(' ')} />`, '', '```tsx', ...imports, code, '```', ''];
}

function examples(kit: DocsKit, entry: StoryCatalogueEntry): string[] {
  const presets = Object.keys(entry.presets);
  const first = presets.includes(DEFAULT_SECTION) ? [] : exampleBlock(kit, entry, undefined);
  return [...first, ...presets.flatMap((preset) => exampleBlock(kit, entry, preset))];
}

function links(kit: DocsKit, entry: StoryCatalogueEntry, source: string | undefined): string[] {
  const example = `${DOCS_BASE}${kit.example.elements}${kebab(entry.group)}`;
  return [
    `- <a href="${example}" target="_self">Open in the ${kit.example.title}</a>`,
    ...(source === undefined ? [] : [`- [The source of ${entry.name} on GitHub](${REPO_BLOB}${source})`]),
  ];
}

/** The page of one story: the about text, one example and its code per preset, the props and the links. */
export function renderComponentPage(kit: DocsKit, entry: StoryCatalogueEntry, source: string | undefined): string {
  return page([
    `# ${escapeTags(entry.title)}`,
    '',
    `Kit: ${kit.label} (${kit.library}). Group: ${escapeTags(entry.group)}.`,
    '',
    ...(entry.about === '' ? [] : [escapeTags(entry.about), '']),
    '## Examples',
    '',
    ...examples(kit, entry),
    '## Props',
    '',
    ...propsTable(entry),
    '',
    '## Links',
    '',
    ...links(kit, entry, source),
  ]);
}

function indexSection(catalogue: KitCatalogue): string[] {
  const { kit, entries } = catalogue;
  return [
    `## ${kit.label} (${kit.library}) {#${kit.anchor}}`,
    '',
    ...groupOrder(entries).flatMap((group) => {
      const items = entries.filter((entry) => entry.group === group);
      const list = items.map((entry) => `[${escapeTags(entry.title)}](${componentLink(kit.kit, group, entry.id)})`).join(', ');
      return [`### ${escapeTags(group)} {#${kit.anchor}-${kebab(group)}}`, '', `<KitGallery kit="${kit.kit}" group="${attrValue(group)}" slug="${kebab(group)}" />`, '', `${list}.`, ''];
    }),
  ];
}

/** The overview of `/components/`: a section per kit with a live gallery per group. */
export function renderComponentIndex(catalogues: readonly KitCatalogue[]): string {
  return page([
    '# Components',
    '',
    'The framework has two UI kits. The Admin kit is the React kit of the console. The Client kit is the Solid kit of the client app.',
    'Each component page shows the examples of one component, the code of each example and the props.',
    '',
    ...catalogues.flatMap(indexSection),
  ]);
}

/** The sidebar of `/components/`: the overview, then each kit with its groups in the kit group order. */
export function componentSidebar(catalogues: readonly KitCatalogue[]): SidebarItem[] {
  return [
    { text: 'Components', items: [{ text: 'Overview', link: '/components/' }] },
    ...catalogues.map(({ kit, entries }) => ({
      text: `${kit.label} (${kit.library})`,
      items: groupOrder(entries).map((group) => ({
        text: group,
        collapsed: true,
        items: entries.filter((entry) => entry.group === group).map((entry) => ({ text: entry.title, link: componentLink(kit.kit, group, entry.id) })),
      })),
    })),
  ];
}
