// The rules of the stat card.
import { EASE, type KitCssPart, MOTION } from './shared.mts';

export const STAT_CARD_PART: KitCssPart = {
  name: 'stat-card',
  components: ['stat-card'],
  contexts: ['skeleton'],
  css: `.lw-stat-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  grid-template-areas: "label corner icon" "value value icon" "hint hint hint";
  align-content: start;
  gap: 8px 0;
  min-width: 0;
  padding: 20px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-md);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: var(--lw-shadow-card);
  color: var(--lw-color-on-surface);
  font: 14px/1.4 var(--lw-font-sans);
  transition: border-color ${MOTION.base} ${EASE.both}, box-shadow ${MOTION.base} ${EASE.both};
}
.lw-stat-card:hover { border-color: color-mix(in srgb, var(--lw-color-primary) 20%, var(--lw-color-outline-variant)); box-shadow: 0 4px 6px -1px color-mix(in srgb, var(--lw-color-shadow) 10%, transparent), 0 2px 4px -2px color-mix(in srgb, var(--lw-color-shadow) 10%, transparent); }
.lw-stat-card--live { border-color: color-mix(in srgb, var(--lw-color-success) 40%, var(--lw-color-outline-variant)); }
.lw-stat-card__head { grid-area: label; align-self: center; display: flex; align-items: center; gap: 6px; min-width: 0; }
.lw-stat-card__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--lw-color-on-surface-variant); font-size: 14px; font-weight: 500; }
.lw-stat-card__corner { grid-area: corner; display: inline-flex; align-items: center; gap: 8px; margin-left: 12px; color: var(--lw-color-on-surface-variant); }
.lw-stat-card__icon { grid-area: icon; display: inline-grid; margin-left: 12px; place-items: center; width: 40px; height: 40px; border-radius: var(--lw-radius-sm); background: color-mix(in srgb, var(--lw-color-primary) 10%, transparent); color: var(--lw-color-primary); transition: transform ${MOTION.base} ${EASE.both}; }
.lw-stat-card__icon svg { width: 20px; height: 20px; }
.lw-stat-card__icon--ring { background: none; color: inherit; }
.lw-stat-card__icon--ring svg { width: 40px; height: 40px; }
.lw-stat-card:hover > .lw-stat-card__icon { transform: scale(1.1); }
.lw-stat-card__value { grid-area: value; font-size: 24px; font-weight: 700; letter-spacing: -0.01em; line-height: 1.2; font-variant-numeric: tabular-nums; }
.lw-stat-card__hint { grid-area: hint; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--lw-color-on-surface-variant); font-size: 13px; }
/* The secondary lines and the chart follow the named rows in their own full-width rows. */
.lw-stat-card__secondary { grid-column: 1 / -1; min-width: 0; color: var(--lw-color-on-surface-variant); font-size: 13px; font-variant-numeric: tabular-nums; }
.lw-stat-card--chart { padding-bottom: 0; }
.lw-stat-card__chart { grid-column: 1 / -1; min-width: 0; margin: 0 -20px; overflow: hidden; border-radius: 0 0 calc(var(--lw-radius-md) - 1px) calc(var(--lw-radius-md) - 1px); }
.lw-stat-card > .lw-skeleton { grid-area: value; height: 28px; width: 96px; }
@media (prefers-reduced-motion: reduce) {
  .lw-stat-card, .lw-stat-card__icon { transition: none; }
  .lw-stat-card:hover > .lw-stat-card__icon { transform: none; }
}
`,
};
