/** @jsxImportSource solid-js */
// The Separator cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Separator } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  separator: () => <Separator orientation="vertical" decorative={false} />,
};
