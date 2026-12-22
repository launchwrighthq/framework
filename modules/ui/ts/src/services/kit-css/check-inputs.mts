// The rules of the checkbox and the toggle.
import { EASE, FEEDBACK, FOCUS_RING, type KitCssPart, MOTION, solid } from './shared.mts';

/** A lucide path as a mask, so the mark takes its colour from the theme. */
const mark = (path: string): string =>
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='${path}'/%3E%3C/svg%3E") center / contain no-repeat`;

export const CHECK_INPUTS_PART: KitCssPart = {
  name: 'check-inputs',
  components: ['checkbox', 'toggle'],
  contexts: [],
  css: `.lw-checkbox { display: inline-flex; align-items: center; gap: 10px; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); cursor: pointer; }
.lw-checkbox:has(> .lw-checkbox__box:disabled) { cursor: not-allowed; }
.lw-checkbox__box {
  appearance: none;
  box-sizing: border-box;
  display: grid;
  flex: none;
  place-items: center;
  width: 18px;
  height: 18px;
  margin: 0;
  border: 1.5px solid var(--lw-color-outline);
  border-radius: 5px;
  background: var(--lw-color-surface-container-lowest);
  cursor: inherit;
  transition: ${FEEDBACK};
}
.lw-checkbox__box::before { content: ""; width: 14px; height: 14px; background: var(--lw-color-on-primary); mask: ${mark('M20 6 9 17l-5-5')}; opacity: 0; }
.lw-checkbox__box:is(:checked, :indeterminate) { border-color: var(--lw-color-primary); background: var(--lw-color-primary); }
.lw-checkbox__box:is(:checked, :indeterminate)::before { opacity: 1; }
.lw-checkbox__box:indeterminate::before { mask: ${mark('M5 12h14')}; }
.lw-checkbox:hover > .lw-checkbox__box:not(:disabled, :checked, :indeterminate) { border-color: var(--lw-color-on-surface-variant); }
.lw-checkbox:active > .lw-checkbox__box:not(:disabled, :checked, :indeterminate) { background: var(--lw-color-surface-container-high); }
.lw-checkbox:hover > .lw-checkbox__box:is(:checked, :indeterminate):not(:disabled) { border-color: ${solid('primary', 'hover')}; background: ${solid('primary', 'hover')}; }
.lw-checkbox:active > .lw-checkbox__box:is(:checked, :indeterminate):not(:disabled) { border-color: ${solid('primary', 'pressed')}; background: ${solid('primary', 'pressed')}; }
.lw-checkbox .lw-checkbox__box[aria-invalid="true"]:not(:checked, :indeterminate) { border-color: var(--lw-color-error); }
.lw-checkbox__box:focus-visible ${FOCUS_RING}
.lw-checkbox__box:disabled { opacity: 0.5; }
.lw-toggle {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 0;
  border: 0;
  background: none;
  font: 14px/1.4 var(--lw-font-sans);
  color: var(--lw-color-on-surface);
  text-align: start;
  cursor: pointer;
}
.lw-toggle__track {
  position: relative;
  box-sizing: border-box;
  flex: none;
  width: 44px;
  height: 24px;
  border: 2px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-surface-container-highest);
  transition: ${FEEDBACK};
}
.lw-toggle__thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 14px;
  height: 14px;
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-outline);
  transition: transform ${MOTION.fast} ${EASE.both};
}
.lw-toggle[aria-checked="true"] .lw-toggle__track { border-color: var(--lw-color-primary); background: var(--lw-color-primary); }
.lw-toggle[aria-checked="true"] .lw-toggle__thumb { background: var(--lw-color-on-primary); transform: translateX(20px); }
.lw-toggle:hover:not(:disabled) .lw-toggle__track { border-color: var(--lw-color-on-surface-variant); }
.lw-toggle:active:not(:disabled) .lw-toggle__track { background: var(--lw-color-outline-variant); }
.lw-toggle[aria-checked="true"]:hover:not(:disabled) .lw-toggle__track { border-color: ${solid('primary', 'hover')}; background: ${solid('primary', 'hover')}; }
.lw-toggle[aria-checked="true"]:active:not(:disabled) .lw-toggle__track { border-color: ${solid('primary', 'pressed')}; background: ${solid('primary', 'pressed')}; }
.lw-toggle[aria-invalid="true"]:not(:disabled) .lw-toggle__track { border-color: var(--lw-color-error); }
.lw-toggle:focus-visible { outline: none; }
.lw-toggle:focus-visible .lw-toggle__track { box-shadow: var(--lw-focus-ring); }
.lw-toggle:disabled { cursor: not-allowed; opacity: 0.5; }
/* A forced palette drops the drawn fills, so the browser draws its own box there. */
@media (forced-colors: active) {
  .lw-checkbox__box { appearance: auto; }
  .lw-checkbox__box::before { content: none; }
}
/* Feedback without motion: the colours of hover and press stay, the transition and the move go. */
@media (prefers-reduced-motion: reduce) {
  .lw-checkbox__box, .lw-toggle__track, .lw-toggle__thumb { transition: none; }
}
`,
};
