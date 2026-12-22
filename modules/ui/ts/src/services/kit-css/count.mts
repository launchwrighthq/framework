// The rules of the count. The pill itself is a badge, and the placeholder is a skeleton.
import type { KitCssPart } from './shared.mts';

export const COUNT_PART: KitCssPart = {
  name: 'count',
  components: ['count'],
  contexts: ['skeleton'],
  css: `/* Both states align by the middle: the placeholder has no text, so its baseline would move the line. */
.lw-count { position: relative; vertical-align: middle; font-variant-numeric: tabular-nums; }
.lw-count__label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.lw-skeleton.lw-count--loading { display: inline-block; width: 32px; height: 20px; border-radius: var(--lw-radius-full); }
`,
};
