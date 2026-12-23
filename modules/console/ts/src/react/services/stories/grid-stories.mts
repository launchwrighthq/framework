// The stories of the grid, its cells and the forms, in the order of the Kit section.
import type { Story } from '@launchwrighthq/ui/stories';
import { bulkBarStories } from './bulk-bar.stories.tsx';
import { dataGridStories } from './data-grid.stories.tsx';
import { dateFieldStories } from './date-field.stories.tsx';
import { endpointGridStories } from './endpoint-grid.stories.tsx';
import { filterChipsStories } from './filter-chips.stories.tsx';
import { formLayoutStories } from './form-layout.stories.tsx';
import { formStories } from './form.stories.tsx';
import { gridCellStories } from './grid-cells.stories.tsx';
import { jsonEditorStories } from './json-editor.stories.tsx';

export const gridStories: readonly Story[] = [
  ...dataGridStories,
  ...endpointGridStories,
  ...bulkBarStories,
  ...filterChipsStories,
  ...gridCellStories,
  ...formStories,
  ...formLayoutStories,
  ...dateFieldStories,
  ...jsonEditorStories,
];
