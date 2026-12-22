// The rules of the avatar.
import type { KitCssPart } from './shared.mts';

export const AVATAR_PART: KitCssPart = {
  name: 'avatar',
  components: ['avatar'],
  contexts: [],
  css: `.lw-avatar {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-primary-container);
  color: var(--lw-color-on-primary-container);
  font: 500 16px/1 var(--lw-font-sans);
}
.lw-avatar--xs { width: 24px; height: 24px; font-size: 10px; }
.lw-avatar--sm { width: 32px; height: 32px; font-size: 13px; }
.lw-avatar--lg { width: 56px; height: 56px; font-size: 22px; }
.lw-avatar__image { width: 100%; height: 100%; object-fit: cover; }
`,
};
