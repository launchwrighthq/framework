// The kits and the paths of the component pages of the docs site.
import { kebab } from '@launchwrighthq/kernel/text';

export type DocsKitName = 'react' | 'solid';

/** One kit section of the component pages. */
export interface DocsKit {
  kit: DocsKitName;
  /** The section name, such as `Admin kit`. */
  label: string;
  /** The UI library of the kit. */
  library: string;
  /** The anchor of the kit section on the overview page. */
  anchor: string;
  /** The example app that shows the kit, and the path of its UI elements pages under the site base. */
  example: { title: string; elements: string };
}

export const DOCS_KITS: readonly DocsKit[] = [
  { kit: 'react', label: 'Admin kit', library: 'React', anchor: 'admin-kit', example: { title: 'Admin example', elements: 'examples/admin/ui-elements/' } },
  { kit: 'solid', label: 'Client kit', library: 'Solid', anchor: 'client-kit', example: { title: 'Client example', elements: 'examples/client/app/ui-elements/' } },
];

/** The link of a component page, such as `/components/react/controls/button`. */
export function componentLink(kit: DocsKitName, group: string, id: string): string {
  return `/components/${kit}/${kebab(group)}/${id}`;
}

/** The file of a component page under `docs/site/components/`, such as `react/controls/button.md`. */
export function componentFile(kit: DocsKitName, group: string, id: string): string {
  return `${kit}/${kebab(group)}/${id}.md`;
}
