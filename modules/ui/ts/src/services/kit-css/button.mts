// The rules of the button.
import { FEEDBACK, FOCUS_RING, type KitCssPart, layer, LIVE, solid } from './shared.mts';
import { hitBand } from './touch.mts';

/** The side of a shaped button for each size, equal to the height of that size. */
const SIDES = { xs: 24, sm: 32, md: 36, lg: 44 } as const;
const SHAPED = '.lw-button:is(.lw-button--square, .lw-button--circle)';
const shapedSizes = Object.entries(SIDES)
  .map(([size, side]) => `${SHAPED}.lw-button--${size} { width: ${side}px; padding: 0; }`)
  .join('\n');

export const BUTTON_PART: KitCssPart = {
  name: 'button',
  components: ['button'],
  contexts: [],
  css: `.lw-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  gap: 8px;
  height: 36px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: var(--lw-radius-sm);
  font: 500 14px/20px var(--lw-font-sans);
  white-space: nowrap;
  text-decoration: none;
  cursor: pointer;
  background: var(--lw-color-primary);
  color: var(--lw-color-on-primary);
  transition: ${FEEDBACK};
}
.lw-button:hover${LIVE} { background: ${solid('primary', 'hover')}; }
.lw-button:active${LIVE} { background: ${solid('primary', 'pressed')}; transform: translateY(1px); }
.lw-button:focus-visible ${FOCUS_RING}
.lw-button:disabled, .lw-button[aria-disabled="true"] { cursor: not-allowed; opacity: 0.5; }
.lw-button[aria-busy="true"] { cursor: progress; opacity: 1; }
.lw-button--secondary { background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); border-color: var(--lw-color-outline-variant); box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent); }
.lw-button--secondary:hover${LIVE} { background: var(--lw-color-surface-container); border-color: var(--lw-color-outline); }
.lw-button--secondary:active${LIVE} { background: var(--lw-color-surface-container-high); }
.lw-button--outline { background: transparent; color: var(--lw-color-on-surface); border-color: var(--lw-color-outline); }
.lw-button--outline:hover${LIVE} { background: ${layer('hover')}; }
.lw-button--outline:active${LIVE} { background: ${layer('pressed')}; }
.lw-button--ghost { background: transparent; color: var(--lw-color-on-surface); }
.lw-button--ghost:hover${LIVE} { background: ${layer('hover')}; }
.lw-button--ghost:active${LIVE} { background: ${layer('pressed')}; }
.lw-button--link { background: transparent; color: var(--lw-color-primary); text-underline-offset: 4px; }
.lw-button--link:hover${LIVE} { background: transparent; text-decoration: underline; }
.lw-button--link:active${LIVE} { background: transparent; text-decoration: underline; }
.lw-button--danger { background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
.lw-button--danger:hover${LIVE} { background: ${solid('danger', 'hover')}; }
.lw-button--danger:active${LIVE} { background: ${solid('danger', 'pressed')}; }
.lw-button--xs { height: 24px; padding: 0 8px; gap: 4px; border-radius: min(8px, var(--lw-radius-sm)); font-size: 12px; line-height: 16px; }
.lw-button--sm { height: 32px; padding: 0 12px; }
.lw-button svg { flex: none; width: 16px; height: 16px; }
.lw-button--sm:not(.lw-button--busy-lead, .lw-button--square, .lw-button--circle):has(> :is(svg, .lw-button__spinner):first-child) { padding-left: 10px; }
.lw-button--lg { height: 44px; padding: 0 20px; font-size: 15px; }
.lw-button--icon, .lw-button--icon-sm, .lw-button--icon-xs { position: relative; flex: none; padding: 0; }
.lw-button--icon { width: 36px; }
.lw-button--icon-sm { width: 32px; height: 32px; }
.lw-button--icon-xs { width: 24px; height: 24px; border-radius: min(8px, var(--lw-radius-sm)); }
${SHAPED} { position: relative; flex: none; }
${shapedSizes}
${SHAPED}.lw-button--lg svg { width: 20px; height: 20px; }
.lw-button--circle { border-radius: var(--lw-radius-full); }
.lw-button--full { width: 100%; }
${hitBand(SHAPED)}
.lw-button__spinner {
  box-sizing: border-box;
  flex: none;
  width: 16px;
  height: 16px;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  border-radius: var(--lw-radius-full);
  animation: lw-button-spin 0.8s linear infinite;
}
.lw-button--xs svg, .lw-button--icon-xs svg, .lw-button--xs .lw-button__spinner, .lw-button--icon-xs .lw-button__spinner { width: 12px; height: 12px; }
.lw-button--busy .lw-button__spinner { position: absolute; inset: 0; margin: auto; }
.lw-button--busy > :not(.lw-button__spinner) { opacity: 0; }
/* The spinner leads the label into the padding. Its margins and the margin of ::after take away its width, so the button keeps its width. */
.lw-button--busy-lead .lw-button__spinner { width: 14px; height: 14px; margin-inline: -10px -2px; }
.lw-button--busy-lead::after { content: ""; margin-inline-start: -18px; }
.lw-button--busy-lead.lw-button--xs .lw-button__spinner { width: 10px; height: 10px; margin-inline: -6px -2px; }
.lw-button--busy-lead.lw-button--xs::after { margin-inline-start: -10px; }
.lw-button--busy-lead.lw-button--sm .lw-button__spinner { width: 12px; height: 12px; margin-inline: -8px -4px; }
.lw-button--busy-lead.lw-button--sm::after { margin-inline-start: -16px; }
.lw-button--busy-lead.lw-button--lg .lw-button__spinner { width: 16px; height: 16px; margin-inline: -12px 0; }
.lw-button--busy-lead.lw-button--lg::after { margin-inline-start: -20px; }
@keyframes lw-button-spin { to { transform: rotate(360deg); } }
/* Feedback without motion: the colours of hover and press stay, the transition and the move go. */
@media (prefers-reduced-motion: reduce) {
  .lw-button { transition: none; }
  .lw-button:active${LIVE} { transform: none; }
  .lw-button__spinner { animation: none; }
}
`,
};
