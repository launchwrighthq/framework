// The rules of the card.
import { EASE, type KitCssPart, MOTION } from './shared.mts';

export const CARD_PART: KitCssPart = {
  name: 'card',
  components: ['card'],
  contexts: [],
  css: `.lw-card {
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
.lw-card--refreshing > .lw-card__body { opacity: 0.6; transition: opacity ${MOTION.base} ${EASE.both}; }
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
