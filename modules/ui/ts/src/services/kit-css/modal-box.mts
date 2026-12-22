// The rules that the dialog and the sheet share: the head, the body that scrolls, the sticky
// footer and the close button. Each part gives its own class name.
import { FEEDBACK, FOCUS_RING } from './shared.mts';

/** The ground of a modal box: white in light mode, a lifted grey in dark mode. Each theme block sets `color-scheme`. */
export const MODAL_GROUND = 'light-dark(var(--lw-color-surface-container-lowest), var(--lw-color-surface-container-low))';

/**
 * The rules of the parts of the modal box `box`, such as `.lw-dialog`. The space above and below
 * the body content is in pseudo elements, so a sticky part reaches the edge of the scroll box.
 * `rest` is the colour of the hairlines while the body does not scroll.
 */
export const modalBox = (box: string, rest: string): string => `${box}__header { flex: none; padding: 18px 24px 11px; border-bottom: 1px solid ${rest}; }
${box}__title { margin: 0; font-size: 18px; font-weight: 500; line-height: 28px; overflow-wrap: anywhere; }
${box}__header:has(> ${box}__close), ${box}:has(> ${box}__close) > ${box}__header { padding-right: 64px; }
${box}__description { margin: 2px 0 0; color: var(--lw-color-on-surface-variant); overflow-wrap: anywhere; }
${box}__close { position: absolute; top: 16px; right: 16px; display: inline-grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: none; color: inherit; cursor: pointer; transition: ${FEEDBACK}; }
${box}__close:hover { background: var(--lw-color-surface-container); }
${box}__close:active { background: var(--lw-color-surface-container-high); }
${box}__close svg { width: 16px; height: 16px; }
${box}__body { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 0 24px; }
${box}__body::before { content: ''; display: block; flex: none; height: 8px; }
${box}__body::after { content: ''; display: block; flex: none; height: 24px; }
${box}__content { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; }
${box}__content > p { margin: 0; }
${box}__subheader { position: sticky; top: 0; z-index: 2; margin: -8px -24px 16px; padding: 8px 24px 12px; border-bottom: 1px solid var(--lw-color-outline-variant); background: ${MODAL_GROUND}; }
${box}__footer { position: sticky; bottom: 0; z-index: 2; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin: 8px -24px -24px; padding: 15px 24px 16px; border-top: 1px solid ${rest}; background: ${MODAL_GROUND}; }
${box}[data-scrolls] > ${box}__header, ${box}[data-scrolls] > ${box}__body > ${box}__footer, ${box}[data-scrolls] > ${box}__body > * > ${box}__footer { border-color: var(--lw-color-outline-variant); }
${box}[data-scrolls] > ${box}__body::before { height: 16px; }
${box}[data-scrolls] > ${box}__body > ${box}__subheader { margin-top: -16px; }
${box}__close:focus-visible, ${box}:focus-visible ${FOCUS_RING}`;
