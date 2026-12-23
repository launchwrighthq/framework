import { describe, expect, it } from 'vitest';
import { componentSidebar, groupOrder, REPO_BLOB, renderComponentIndex, renderComponentPage } from '../../../docs/component-pages.mts';
import { GENERATED_LINE } from '../../../docs/render.mts';
import { DOCS_BASE } from '../../../docs/site-url.mts';
import { makeCatalogue, makeStoryEntry, REACT_KIT, SOLID_KIT } from './support/story-entry.mts';

const SOURCE = 'modules/ui/ts/src/react/services/controls.tsx';

function sectionOf(text: string, title: string): string {
  const start = text.indexOf(`### ${title}\n`);
  const end = text.indexOf('\n### ', start + 1);
  return text.slice(start, end === -1 ? text.indexOf('\n## ', start) : end);
}

describe('renderComponentPage', () => {
  const text = renderComponentPage(REACT_KIT, makeStoryEntry(), SOURCE);

  it('starts with the generated line, the title, the kit and the about text', () => {
    expect(text.startsWith(`${GENERATED_LINE}\n\n# Button\n\nKit: Admin kit (React). Group: Controls.\n\nA button that starts one action.\n`)).toBe(true);
  });

  it('gives the defaults and each preset a section in that order', () => {
    expect([...text.matchAll(/^### (.+)$/gm)].map((m) => m[1])).toEqual(['Default', 'Danger', 'With label']);
  });

  it('puts the live example and the code of the preset in its section', () => {
    expect(sectionOf(text, 'Danger')).toBe(
      ['### Danger', '', '<KitExample kit="react" story="button" preset="danger" />', '', '```tsx', "import { Button } from '@launchwrighthq/ui/react';", '', '<Button variant="danger">Delete</Button>', '```', ''].join('\n'),
    );
  });

  it('lists each control in the props table with its type and default', () => {
    expect(text).toContain("| `variant` | `'primary' \\| 'danger'` | `\"primary\"` | The weight of the action. |");
    expect(text).toContain('| `onClick` | `function` |  | Called on a click. |');
  });

  it('leaves a control of the sample out of the props table and the code', () => {
    const outcome = { kind: 'select', options: ['rows', 'failed'], default: 'rows', sample: true } as const;
    const page = renderComponentPage(REACT_KIT, makeStoryEntry({ controls: { outcome }, presets: { failed: { outcome: 'failed' } }, defaults: { outcome: 'rows' } }), SOURCE);
    expect(page).not.toContain('outcome');
    expect(sectionOf(page, 'Failed')).toContain('<Button />');
  });

  it('links the example app of the kit and the source file', () => {
    expect(text).toContain(`<a href="${DOCS_BASE}examples/admin/ui-elements/controls" target="_self">Open in the Admin example</a>`);
    expect(text).toContain(`[The source of Button on GitHub](${REPO_BLOB}${SOURCE})`);
  });

  it('marks a filled story and leaves out the import line without a module', () => {
    const page = renderComponentPage(SOLID_KIT, makeStoryEntry({ layout: 'fill', from: undefined, presets: {} }), undefined);
    expect(page).toContain('<KitExample kit="solid" story="button" layout="fill" />');
    expect(page).not.toContain('import {');
    expect(page).not.toContain('on GitHub');
  });

  it('leaves out the defaults section when a preset is named default', () => {
    const page = renderComponentPage(REACT_KIT, makeStoryEntry({ presets: { default: {} } }), SOURCE);
    expect([...page.matchAll(/^### (.+)$/gm)].map((m) => m[1])).toEqual(['Default']);
  });
});

describe('groupOrder', () => {
  it('orders the kit groups first and the project groups after them', () => {
    expect(groupOrder([{ group: 'Notes' }, { group: 'Feedback' }, { group: 'Controls' }, { group: 'Notes' }])).toEqual(['Controls', 'Feedback', 'Notes']);
  });
});

describe('componentSidebar', () => {
  it('groups the pages by kit and then by group', () => {
    const react = makeCatalogue(REACT_KIT, [makeStoryEntry({ id: 'alert', title: 'Alert', group: 'Feedback' }), makeStoryEntry()]);
    const solid = makeCatalogue(SOLID_KIT, [makeStoryEntry({ id: 'notes-summary', title: 'Notes Summary', group: 'Notes' })]);
    expect(componentSidebar([react, solid])).toEqual([
      { text: 'Components', items: [{ text: 'Overview', link: '/components/' }] },
      {
        text: 'Admin kit (React)',
        items: [
          { text: 'Controls', collapsed: true, items: [{ text: 'Button', link: '/components/react/controls/button' }] },
          { text: 'Feedback', collapsed: true, items: [{ text: 'Alert', link: '/components/react/feedback/alert' }] },
        ],
      },
      { text: 'Client kit (Solid)', items: [{ text: 'Notes', collapsed: true, items: [{ text: 'Notes Summary', link: '/components/solid/notes/notes-summary' }] }] },
    ]);
  });
});

describe('renderComponentIndex', () => {
  const text = renderComponentIndex([makeCatalogue(REACT_KIT, [makeStoryEntry()]), makeCatalogue(SOLID_KIT, [makeStoryEntry({ group: 'Section Head' })])]);

  it('opens a section per kit with the anchor of the top navigation', () => {
    expect([...text.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(['Admin kit (React) {#admin-kit}', 'Client kit (Solid) {#client-kit}']);
  });

  it('gives each group a live gallery and the links of its pages', () => {
    expect(text).toContain('### Section Head {#client-kit-section-head}\n\n<KitGallery kit="solid" group="Section Head" slug="section-head" />\n\n[Button](/components/solid/section-head/button).\n');
  });
});
