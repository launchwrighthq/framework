/** @jsxImportSource solid-js */
// The EmptyState cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { EmptyState } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  code: () => <EmptyState code={404} icon={<svg />} title="No such page" actions={<a href="/">Start</a>} secondaryAction={<a href="/help">Help</a>} />,
};
