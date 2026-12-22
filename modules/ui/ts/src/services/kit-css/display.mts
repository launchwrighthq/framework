// The rules of the display module: badge, count, avatar and card. The skeleton is its own part.
import type { KitCssPart } from './shared.mts';

export const DISPLAY_PART: KitCssPart = {
  name: 'display',
  components: ['badge', 'count', 'avatar', 'card'],
  contexts: [],
  css: `.lw-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-surface-container-highest);
  white-space: nowrap;
  color: var(--lw-color-on-surface);
  font: 500 12px/1 var(--lw-font-sans);
}
.lw-badge svg { width: 12px; height: 12px; }
.lw-badge--primary { background: var(--lw-color-primary); color: var(--lw-color-on-primary); }
.lw-badge--secondary { background: var(--lw-color-secondary-container); color: var(--lw-color-on-secondary-container); }
.lw-badge--tertiary { background: var(--lw-color-tertiary); color: var(--lw-color-on-tertiary); }
.lw-badge--error { background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
.lw-badge--success { background: var(--lw-color-success); color: var(--lw-color-on-success); }
.lw-badge--warning { background: var(--lw-color-warning); color: var(--lw-color-on-warning); }
.lw-badge--info { background: var(--lw-color-info); color: var(--lw-color-on-info); }

/* Both states align by the middle: the placeholder has no text, so its baseline would move the line. */
.lw-count { position: relative; vertical-align: middle; font-variant-numeric: tabular-nums; }
.lw-count__label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
/* The placeholder is a skeleton too, and the skeleton part loads first. */
.lw-count--loading { display: inline-block; width: 32px; height: 20px; border-radius: var(--lw-radius-full); }

.lw-avatar {
  display: inline-grid;
  place-items: center;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-primary-container);
  color: var(--lw-color-on-primary-container);
  font: 500 16px/1 var(--lw-font-sans);
}
.lw-avatar--sm { width: 32px; height: 32px; font-size: 13px; }
.lw-avatar--lg { width: 56px; height: 56px; font-size: 22px; }
.lw-avatar__image { width: 100%; height: 100%; object-fit: cover; }

.lw-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  padding: 20px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-md);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: var(--lw-shadow-card);
  color: var(--lw-color-on-surface);
  font: 14px/1.5 var(--lw-font-sans);
}
.lw-card__actions { display: flex; align-items: center; gap: 8px; }
.lw-card > * { min-width: 0; }
.lw-card__body { min-width: 0; }
.lw-card__body > * + * { margin-top: 16px; }
/* A refetch: the last answer stays at 60 % under a 2 px bar at the top of the card. */
.lw-card--refreshing { position: relative; }
.lw-card--refreshing > .lw-card__body { opacity: 0.6; transition: opacity 150ms ease; }
/* The element covers the card inside its border, so the card curve clips the bar. The card itself never clips: a menu may leave it. */
.lw-card__progress { position: absolute; inset: 0; overflow: hidden; pointer-events: none; border-radius: inherit; }
.lw-card__progress::before { content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px; background: color-mix(in srgb, var(--lw-color-primary) 20%, transparent); }
.lw-card__progress::after { content: ""; position: absolute; top: 0; left: 0; width: 30%; height: 2px; background: var(--lw-color-primary); animation: lw-progress 1.1s ease-in-out infinite; }
@keyframes lw-progress { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
@media (prefers-reduced-motion: reduce) {
  .lw-card__progress::after { width: 100%; animation: none; }
}
`,
};
