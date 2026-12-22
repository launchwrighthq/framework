/** @jsxImportSource react */
// The Separator cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { Separator } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  separator: () => <Separator orientation="vertical" decorative={false} />,
};
