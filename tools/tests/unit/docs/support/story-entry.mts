import type { StoryCatalogueEntry } from '../../../../../modules/lab/ts/src/services/story-catalogue.mts';
import type { KitCatalogue } from '../../../../docs/component-pages.mts';
import { DOCS_KITS } from '../../../../docs/component-paths.mts';

export const REACT_KIT = DOCS_KITS[0] as KitCatalogue['kit'];
export const SOLID_KIT = DOCS_KITS[1] as KitCatalogue['kit'];

/** A button story of the React kit, with two presets. */
export function makeStoryEntry(overrides: Partial<StoryCatalogueEntry> = {}): StoryCatalogueEntry {
  return {
    id: 'button',
    group: 'Controls',
    title: 'Button',
    name: 'Button',
    about: 'A button that starts one action.',
    from: '@launchwrighthq/ui/react',
    layout: 'centered',
    controls: {
      children: { kind: 'text', default: 'Save', about: 'The button text.' },
      variant: { kind: 'select', options: ['primary', 'danger'], default: 'primary', about: 'The weight of the action.' },
      onClick: { kind: 'action', name: 'onClick', about: 'Called on a click.' },
    },
    presets: { danger: { variant: 'danger', children: 'Delete' }, 'with-label': { children: 'Save all' } },
    defaults: { children: 'Save', variant: 'primary' },
    ...overrides,
  };
}

export function makeCatalogue(kit: KitCatalogue['kit'], entries: StoryCatalogueEntry[], sources: Record<string, string> = {}): KitCatalogue {
  return { kit, entries, sources: new Map(Object.entries(sources)) };
}
