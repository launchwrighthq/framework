// The pieces that the parts of the kit stylesheet share. A part names `--lw-*` variables only
// (renderCss), so it holds no colour and follows the theme in light and dark.
import type { ComponentName } from '../classes.mts';
import { KIT_LAYER, layeredCss } from '../css-layers.mts';

// A theme file from before the client variables has none of them, so each use names its default.
/** The time of a transition: feedback on a control, a change of a part, and a layer that crosses the screen. */
export const MOTION = { fast: 'var(--lw-motion-fast, 120ms)', base: 'var(--lw-motion, 200ms)', slow: 'var(--lw-motion-slow, 320ms)' } as const;
/** `both` for a change in place, `out` for a part that comes in. */
export const EASE = { both: 'var(--lw-ease, ease)', out: 'var(--lw-ease-out, ease-out)' } as const;
/** The stack order of the fixed layers. A panel in the top layer needs none. */
export const LAYER = { nav: 'var(--lw-layer-nav, 40)', sheet: 'var(--lw-layer-sheet, 50)', toast: 'var(--lw-layer-toast, 60)' } as const;
/** The smallest side of a touch target. */
export const HIT = 'var(--lw-hit, 44px)';
/** The part of the screen that the device or the host covers. */
export const INSET = { top: 'var(--lw-inset-top, env(safe-area-inset-top, 0px))', bottom: 'var(--lw-inset-bottom, env(safe-area-inset-bottom, 0px))' } as const;
/** The type scale. */
export const TEXT = {
  xs: 'var(--lw-text-xs, 11px)',
  sm: 'var(--lw-text-sm, 12px)',
  md: 'var(--lw-text-md, 14px)',
  lg: 'var(--lw-text-lg, 18px)',
  xl: 'var(--lw-text-xl, 24px)',
  display: 'var(--lw-text-display, clamp(28px, 8vw, 40px))',
} as const;

// The hover and press feedback of a clickable control. The reduced-motion block of each part turns it off.
export const FEEDBACK = ['background-color', 'border-color', 'box-shadow', 'color', 'transform'].map((name) => `${name} ${MOTION.fast} ${EASE.both}`).join(', ');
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

/** The ink of a control over a picture: white in both colour modes, because a picture does not follow the mode. */
export const ON_ART = 'light-dark(var(--lw-color-surface-container-lowest), var(--lw-color-on-surface))';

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
