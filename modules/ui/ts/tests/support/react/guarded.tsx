/** @jsxImportSource react */
// The Guarded cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { Guarded } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  guarded: () => <Guarded reason="Ask an owner"><button disabled>Send</button></Guarded>,
  allowed: () => <Guarded reason={null}><button>Send</button></Guarded>,
};
