// The rules of the sheet.
import { MODAL_GROUND, modalBox } from './modal-box.mts';
import type { KitCssPart } from './shared.mts';

// Leaves out an element whose footer belongs to a sheet nested in it.
const OUTER = ':not(:has(.lw-sheet .lw-sheet__footer))';

export const SHEET_PART: KitCssPart = {
  name: 'sheet',
  components: ['sheet'],
  contexts: ['tooltip'],
  css: `.lw-sheet__backdrop { position: fixed; inset: 0; display: flex; background: var(--lw-scrim); z-index: 50; animation: lw-sheet-fade 150ms ease-out; }
.lw-sheet {
  position: relative;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: min(448px, 100%);
  max-height: 100%;
  overflow: hidden;
  margin-left: auto;
  border: 0 solid var(--lw-color-outline-variant);
  border-left-width: 1px;
  background: ${MODAL_GROUND};
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  font: 14px/1.5 var(--lw-font-sans);
  text-align: start;
  white-space: normal;
  animation: lw-sheet-right 150ms ease-out;
}
.lw-sheet--sm { width: min(384px, 100%); }
.lw-sheet--lg { width: min(512px, 100%); }
.lw-sheet--xl { width: min(576px, 100%); }
.lw-sheet--2xl { width: min(672px, 100%); }
.lw-sheet--3xl { width: min(768px, 100%); }
.lw-sheet--left { margin-left: 0; margin-right: auto; border-width: 0 1px 0 0; animation-name: lw-sheet-left; }
.lw-sheet--top { width: 100%; max-height: 85vh; margin: 0 0 auto; border-width: 0 0 1px; border-radius: 0 0 var(--lw-radius-lg) var(--lw-radius-lg); animation-name: lw-sheet-top; }
.lw-sheet--bottom { width: 100%; max-height: 85vh; margin: auto 0 0; border-width: 1px 0 0; border-radius: var(--lw-radius-lg) var(--lw-radius-lg) 0 0; animation-name: lw-sheet-bottom; }
${modalBox('.lw-sheet', 'var(--lw-color-outline-variant)')}
.lw-sheet > .lw-sheet__body::before { height: 16px; }
.lw-sheet > .lw-sheet__body > .lw-sheet__subheader { margin-top: -16px; }
/* A footer stands at the bottom edge of a full-height sheet, also under short content or deep in a
   form. Each element from the body down to the footer becomes a column that fills the sheet. */
.lw-sheet__body:has(.lw-sheet__footer)${OUTER}, .lw-sheet__body :has(.lw-sheet__footer):not(.lw-sheet, [hidden])${OUTER} { display: flex; flex-direction: column; align-items: stretch; }
.lw-sheet__body :has(.lw-sheet__footer):not(.lw-sheet, [hidden])${OUTER} { flex: 1 0 auto; }
.lw-sheet__body:has(.lw-sheet__footer)${OUTER} { scroll-padding-bottom: 72px; }
.lw-sheet__body .lw-sheet__footer { margin-top: auto; }
.lw-sheet__body:has(> .lw-sheet__footer):not(:has(> .lw-sheet__content)), .lw-sheet__body :has(> .lw-sheet__footer):not(:has(> .lw-sheet__content)) { gap: 16px; }
.lw-sheet__footer > :is(p, span):first-child:not(.lw-tooltip) { min-width: 0; margin: 0 auto 0 0; align-self: center; color: var(--lw-color-on-surface-variant); }
.lw-sheet__content { padding-bottom: 24px; }
.lw-sheet__backdrop[data-state="closed"] { animation: lw-sheet-fade 150ms ease-in reverse forwards; }
.lw-sheet__backdrop[data-state="closed"] > .lw-sheet { animation-timing-function: ease-in; animation-direction: reverse; animation-fill-mode: forwards; }
@keyframes lw-sheet-fade { from { opacity: 0; } }
@keyframes lw-sheet-right { from { transform: translateX(8px); } }
@keyframes lw-sheet-left { from { transform: translateX(-8px); } }
@keyframes lw-sheet-top { from { transform: translateY(-8px); } }
@keyframes lw-sheet-bottom { from { transform: translateY(8px); } }
@media (prefers-reduced-motion: reduce) {
  .lw-sheet__backdrop, .lw-sheet, .lw-sheet__backdrop[data-state="closed"], .lw-sheet__backdrop[data-state="closed"] > .lw-sheet { animation: none; }
  .lw-sheet__close { transition: none; }
}
`,
};
