/** @jsxImportSource solid-js */
// The Guarded cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Guarded } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  guarded: () => <Guarded reason="Ask an owner"><button disabled>Send</button></Guarded>,
  allowed: () => <Guarded reason={null}><button>Send</button></Guarded>,
};
