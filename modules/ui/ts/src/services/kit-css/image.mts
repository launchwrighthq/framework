// The rules of the image.
import type { KitCssPart } from './shared.mts';

export const IMAGE_PART: KitCssPart = {
  name: 'image',
  components: ['image'],
  contexts: [],
  css: `.lw-image { position: relative; display: block; box-sizing: border-box; width: 100%; min-width: 0; overflow: hidden; border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container); color: var(--lw-color-on-surface-variant); }
.lw-image__art, .lw-image__wash { position: absolute; inset: 0; display: block; width: 100%; height: 100%; max-width: none; border: 0; object-fit: cover; }
.lw-image__art { object-position: var(--lw-image-position, center); font: 12px/1.4 var(--lw-font-sans); }
.lw-image--contain > .lw-image__art, .lw-image--blur > .lw-image__art { object-fit: contain; }
/* The blur fades out at the edge of its element, and the scale moves that edge out of the frame. */
.lw-image__wash { filter: blur(24px); transform: scale(1.2); }
.lw-image__fallback { position: absolute; inset: 0; display: grid; place-items: center; }
.lw-image__fallback > svg { width: 24px; height: 24px; }
`,
};
