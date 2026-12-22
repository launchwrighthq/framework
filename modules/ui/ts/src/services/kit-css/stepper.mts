// The rules of the stepper: a row of numbered steps, or a column of steps with a state icon.
import { FOCUS_RING, type KitCssPart } from './shared.mts';

export const STEPPER_PART: KitCssPart = {
  name: 'stepper',
  components: ['stepper'],
  contexts: ['spinner'],
  css: `.lw-stepper { display: flex; flex-wrap: wrap; gap: 8px 16px; margin: 0; padding: 0; list-style: none; font: 14px/20px var(--lw-font-sans); color: var(--lw-color-on-surface-variant); }
.lw-stepper__step { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.lw-stepper__step + .lw-stepper__step::before { content: ""; flex: none; width: 20px; height: 1px; margin: 0 4px 0 -4px; background: var(--lw-color-outline-variant); }
.lw-stepper__index {
  box-sizing: border-box;
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-full);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.lw-stepper__index svg { width: 14px; height: 14px; stroke-width: 2.5; }
.lw-stepper__step--done { color: var(--lw-color-on-surface); }
.lw-stepper__step--done .lw-stepper__index { background: var(--lw-color-success-container); color: var(--lw-color-on-success-container); border-color: transparent; }
.lw-stepper__step--current { color: var(--lw-color-on-surface); font-weight: 500; }
.lw-stepper__step--current .lw-stepper__index { background: var(--lw-color-primary); color: var(--lw-color-on-primary); border-color: transparent; }
.lw-stepper__step--running .lw-stepper__index { background: none; }
.lw-stepper__step--failed { color: var(--lw-color-on-surface); }
.lw-stepper__step--failed .lw-stepper__index { background: var(--lw-color-danger-container); color: var(--lw-color-on-danger-container); border-color: transparent; }
.lw-stepper__note { color: var(--lw-color-danger); font-size: 13px; font-weight: 400; }
.lw-stepper__pick { display: inline-flex; align-items: center; gap: 8px; padding: 0; border: 0; border-radius: var(--lw-radius-full); background: none; color: inherit; font: inherit; cursor: pointer; }
.lw-stepper__pick:hover .lw-stepper__label { text-decoration: underline; text-underline-offset: 4px; }
.lw-stepper__pick:focus-visible ${FOCUS_RING}
.lw-stepper__index > .lw-spinner { box-sizing: border-box; width: 16px; height: 16px; }
.lw-stepper--sm { font-size: 12px; }
.lw-stepper--sm .lw-stepper__index { width: 20px; height: 20px; }
.lw-stepper--sm .lw-stepper__index svg { width: 12px; height: 12px; }
.lw-stepper--sm .lw-stepper__note { font-size: 12px; }

/* Vertical: no number and no line, one state icon per step. */
.lw-stepper--vertical { flex-flow: column nowrap; align-items: flex-start; gap: 6px; }
.lw-stepper--vertical > .lw-stepper__step { flex-wrap: wrap; gap: 0 10px; font-weight: 400; }
.lw-stepper--vertical > .lw-stepper__step::before { content: none; }
.lw-stepper--vertical .lw-stepper__pick { gap: 10px; }
.lw-stepper--vertical .lw-stepper__index { width: 16px; height: 16px; border: 0; background: none; color: var(--lw-color-outline); }
.lw-stepper--vertical .lw-stepper__index svg { width: 16px; height: 16px; stroke-width: 2; }
.lw-stepper--vertical .lw-stepper__step--done .lw-stepper__index { color: var(--lw-color-success); }
.lw-stepper--vertical .lw-stepper__step--current .lw-stepper__index { color: var(--lw-color-primary); }
.lw-stepper--vertical .lw-stepper__step--failed .lw-stepper__index { color: var(--lw-color-danger); }
.lw-stepper--vertical .lw-stepper__note { margin-left: 2px; }
`,
};
