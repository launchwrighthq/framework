// The rules of the guarded control.
import { FOCUS_RING, type KitCssPart } from './shared.mts';

export const GUARDED_PART: KitCssPart = {
  name: 'guarded',
  components: ['guarded'],
  contexts: [],
  css: `.lw-guarded { display: inline-flex; border-radius: var(--lw-radius-sm); cursor: not-allowed; }
/* A disabled control swallows the pointer. Without its pointer events, a hover and a tap reach the wrapper. */
.lw-guarded > * { pointer-events: none; }
.lw-guarded:focus-visible ${FOCUS_RING}
`,
};
