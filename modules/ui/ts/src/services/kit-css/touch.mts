// The press area, the transitions and the chosen look that the client controls share.
import { EASE, HIT, MOTION } from './shared.mts';

/** The time and the curve of a state change. */
export const PACE = `${MOTION.fast} ${EASE.both}`;

/** The time and the curve of a part that opens or folds. */
export const FOLD = `${MOTION.base} ${EASE.both}`;

/** The transition of the colours and the edge of a control. */
export const TINT = ['background-color', 'border-color', 'box-shadow', 'color'].map((name) => `${name} ${PACE}`).join(', ');

/**
 * On a touch screen the area that takes the press is at least `HIT` in both directions, and the
 * drawn box stays as it is. The element of `selector` needs `position: relative`.
 */
export const hitBand = (selector: string): string => `@media (pointer: coarse) {
  ${selector}::after { content: ""; position: absolute; top: 50%; left: 50%; width: max(100%, ${HIT}); height: max(100%, ${HIT}); transform: translate(-50%, -50%); }
}`;

/** The edge, the fill and the ink of a chosen control. */
export const CHOSEN = 'border-color: var(--lw-color-primary); background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container);';

/** The fill of a chosen control under the pointer or the press. */
export const chosenFill = (state: 'hover' | 'pressed'): string =>
  `color-mix(in srgb, var(--lw-color-primary-container), var(--lw-color-on-primary-container) var(--lw-state-${state}))`;

/** Text for assistive technology only. */
export const HIDDEN_TEXT = '{ position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }';
