// The pieces that the parts of the kit stylesheet share. A part names `--lw-*` variables only
// (renderCss), so it holds no colour and follows the theme in light and dark.
import type { ComponentName } from '../classes.mts';
import { KIT_LAYER, layeredCss } from '../css-layers.mts';

// The hover and press feedback of a clickable control. The reduced-motion block of each part turns it off.
export const FEEDBACK = 'background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease, color 120ms ease, transform 120ms ease';
// A disabled or loading button takes no hover and no press.
export const LIVE = ':not(:disabled, [aria-disabled="true"], [aria-busy="true"])';
// A solid fill moves toward the ink: darker in light mode, lighter in dark mode, where the text on
// a solid fill is dark. Twice the state layer, so the change shows on a saturated fill.
export const solid = (fill: string, state: 'hover' | 'pressed'): string =>
  `color-mix(in srgb, var(--lw-color-${fill}), var(--lw-color-on-surface) calc(var(--lw-state-${state}) * 2))`;
// A fill of the state layer on any ground: on-surface at the state share over transparent.
export const layer = (state: 'hover' | 'pressed'): string => `color-mix(in srgb, var(--lw-color-on-surface) var(--lw-state-${state}), transparent)`;

/** The fill of a raised surface, such as a toast. Light mode lifts it with a shadow, dark mode with a lighter grey. */
export const RAISED = 'light-dark(var(--lw-color-surface-container-lowest), var(--lw-color-surface-container-high))';

/** The focus ring of a control. */
export const FOCUS_RING = '{ outline: none; box-shadow: var(--lw-focus-ring); }';

/** The root of a labelled field: the label, the control and the hint in one column. */
export const FIELD_ROOT = '{ position: relative; display: grid; gap: 4px; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }';

/** The box of a free-text field: a text area, a combobox and a code input. */
export const TEXT_BOX = `{
  padding: 8px 12px;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  color: var(--lw-color-on-surface);
  font: inherit;
}`;

/** The box of a fixed-height outline control: a popover or menu trigger, a copy button, a toggle group item and a pager item. */
export const outlineControl = (selector: string): string => `${selector} {
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: transparent;
  color: var(--lw-color-on-surface);
  font: 500 14px/1 var(--lw-font-sans);
  white-space: nowrap;
  flex: none;
  cursor: pointer;
  transition: ${FEEDBACK};
}`;

/** The hover and press fills of the outline controls `selectors`. */
export function outlineStates(selectors: readonly string[]): string {
  const on = (state: string): string => selectors.map((selector) => `${selector}:${state}`).join(', ');
  return `${on('hover')} { background: var(--lw-color-surface-container); }
${on('active')} { background: var(--lw-color-surface-container-high); transform: translateY(1px); }`;
}

/** One part of the kit stylesheet: the rules of the components of one kit module. */
export interface KitCssPart {
  /** The file name without `.css`: the kit module that imports it, or `skeleton`, which two modules share. */
  readonly name: string;
  readonly components: readonly ComponentName[];
  /** Components of other parts that a rule of this part names as context, such as a skeleton inside a stat card. */
  readonly contexts: readonly ComponentName[];
  /** The rules, unlayered, each line from column 0. */
  readonly css: string;
}

/** The text of the CSS file of `part`: its rules in the kit layer. */
export function kitCssFile(part: KitCssPart): string {
  return `/* GENERATED from ${part.name}.mts by pnpm --filter @launchwrighthq/ui kit-css. Do not edit. */\n${layeredCss(KIT_LAYER, part.css)}`;
}
