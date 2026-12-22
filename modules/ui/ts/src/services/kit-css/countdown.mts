// The rules of the countdown, as boxes and as a pill.
import type { KitCssPart } from './shared.mts';

export const COUNTDOWN_PART: KitCssPart = {
  name: 'countdown',
  components: ['countdown'],
  contexts: [],
  css: `/* The figures run from the largest unit to the smallest in every language, so right-to-left text around them does not turn them. */
.lw-countdown { display: inline-flex; direction: ltr; max-width: 100%; font: 14px/1 var(--lw-font-sans); font-variant-numeric: tabular-nums; color: var(--lw-color-on-surface); }
.lw-countdown--boxes { gap: 8px; }
.lw-countdown__box { box-sizing: border-box; display: grid; flex: 0 1 auto; align-content: center; justify-items: center; gap: 4px; min-width: 56px; padding: 8px 6px; border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-high); }
.lw-countdown__figure { font-size: 20px; font-weight: 700; line-height: 24px; }
.lw-countdown__unit { color: var(--lw-color-on-surface-variant); font-size: var(--lw-text-xs, 11px); line-height: 14px; }
.lw-countdown--lg > .lw-countdown__box { min-width: 72px; padding: 12px 8px; border-radius: var(--lw-radius-md); }
.lw-countdown--lg > .lw-countdown__box > .lw-countdown__figure { font-size: 28px; line-height: 32px; }
.lw-countdown--lg > .lw-countdown__box > .lw-countdown__unit { font-size: 12px; line-height: 16px; }
.lw-countdown--pill { flex: none; align-items: center; gap: 6px; box-sizing: border-box; height: 28px; padding: 0 12px 0 10px; border-radius: var(--lw-radius-full); background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); font-weight: 700; white-space: nowrap; }
.lw-countdown--pill.lw-countdown--lg { gap: 10px; height: 44px; padding: 0 20px 0 16px; font-size: 22px; }
.lw-countdown__mark { flex: none; width: 16px; height: 16px; }
.lw-countdown--lg > .lw-countdown__mark { width: 20px; height: 20px; }
.lw-countdown__day { margin-inline-end: 0.3em; }
.lw-countdown__colon { padding: 0 1px; opacity: 0.6; }
/* Under a day a dot takes the place of the clock. */
.lw-countdown__dot { position: relative; flex: none; margin-inline: 2px 4px; width: 8px; height: 8px; border-radius: var(--lw-radius-full); background: var(--lw-color-error); }
.lw-countdown__dot::after { content: ""; position: absolute; inset: 0; border-radius: inherit; background: inherit; opacity: 0; animation: lw-countdown-pulse 1.4s ease-out infinite; }
@keyframes lw-countdown-pulse { from { opacity: 0.6; transform: scale(1); } to { opacity: 0; transform: scale(3); } }
@media (prefers-reduced-motion: reduce) {
  .lw-countdown__dot::after { animation: none; }
}
`,
};
