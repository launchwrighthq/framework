/** @jsxImportSource solid-js */
// The Collapsible cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Collapsible } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  collapsible: () => <Collapsible title="Advanced" end="4" defaultOpen>Body</Collapsible>,
  folded: () => <Collapsible title="Advanced">Body</Collapsible>,
  owned: () => <Collapsible title="Advanced" open={false}>Body</Collapsible>,
};
