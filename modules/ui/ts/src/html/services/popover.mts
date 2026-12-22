// `data-lw="popover"` and `data-lw="collapsible"`: a trigger button and the panel that it opens.
import { applyKey } from '../../services/machines/machine.mts';
import { DisclosureMachine, overlayKey } from '../../services/machines/overlay.mts';
import { trackOverlay } from '../../services/overlay-stack.mts';
import { type PlacementOptions, placePanel } from '../../services/placement.mts';
import { onPressOutside } from '../../services/select-dom.mts';
import { icon } from './icons.mts';
import { ALIGNS, asksClose, type Binder, choice, classesOf, idOf, part, SIDES, uniqueId } from './markup.mts';
import { render, setAttributes } from './view.mts';

export interface PopoverParts {
  root: HTMLElement;
  trigger: HTMLElement;
  panel: HTMLElement;
}

/**
 * Shows the panel at its trigger until the returned call. A press outside calls `close`. Escape and
 * a `data-lw-close` control also give the focus back to the trigger.
 */
export function showPopover({ root, trigger, panel }: PopoverParts, close: () => void, placement: PlacementOptions = {}): () => void {
  const dismiss = (): void => {
    close();
    trigger.focus();
  };
  const onKeyDown = (event: KeyboardEvent): void => applyKey(event, overlayKey(event, dismiss, panel, { modal: false }));
  const onClick = (event: Event): void => {
    if (asksClose(event.target, panel)) dismiss();
  };
  panel.hidden = false;
  const unplace = placePanel(trigger, panel, placement);
  const untrack = trackOverlay(dismiss);
  const unpress = onPressOutside(root, close);
  root.addEventListener('keydown', onKeyDown);
  panel.addEventListener('click', onClick);
  return () => {
    root.removeEventListener('keydown', onKeyDown);
    panel.removeEventListener('click', onClick);
    unpress();
    untrack();
    unplace();
    panel.hidden = true;
  };
}

/** The ARIA of a popover. Without a name of its own, the panel takes the one of its trigger. */
export function linkPopover({ trigger, panel }: PopoverParts): void {
  const base = uniqueId();
  const triggerId = idOf(trigger, `${base}-trigger`);
  setAttributes(trigger, { 'aria-expanded': false, 'aria-controls': idOf(panel, `${base}-panel`), 'aria-haspopup': 'dialog' });
  setAttributes(panel, { role: 'dialog', tabindex: -1, 'aria-labelledby': panel.hasAttribute('aria-label') ? undefined : triggerId });
}

export const bindPopover: Binder = (root) => {
  const parts: PopoverParts = { root, trigger: part(root, '.lw-popover__trigger'), panel: part(root, '.lw-popover__panel') };
  const { trigger, panel } = parts;
  const placement = { side: choice(root, 'side', SIDES), align: choice(root, 'align', ALIGNS) };
  const m = new DisclosureMachine(() => ({}));
  let hide: (() => void) | null = null;
  linkPopover(parts);
  panel.hidden = true;
  const unsubscribe = m.subscribe(() => {
    trigger.setAttribute('aria-expanded', String(m.shown()));
    if (m.shown()) hide ??= showPopover(parts, m.close, placement);
    else {
      hide?.();
      hide = null;
    }
  });
  const toggle = (): void => m.toggle();
  trigger.addEventListener('click', toggle);
  return () => {
    m.close();
    unsubscribe();
    trigger.removeEventListener('click', toggle);
  };
};

export const bindCollapsible: Binder = (root) => {
  const k = classesOf('collapsible');
  const trigger = part(root, '.lw-collapsible__trigger');
  const panel = part(root, '.lw-collapsible__panel');
  const chevron = trigger.querySelector('.lw-collapsible__chevron') === null ? render(icon('chevron-right', k('chevron'))) : null;
  if (chevron !== null) trigger.prepend(chevron);
  const m = new DisclosureMachine(() => ({}));
  const draw = (): void => {
    trigger.setAttribute('aria-expanded', String(m.shown()));
    panel.hidden = !m.shown();
  };
  trigger.setAttribute('aria-controls', idOf(panel, uniqueId()));
  m.setOpen(trigger.getAttribute('aria-expanded') === 'true');
  draw();
  const unsubscribe = m.subscribe(draw);
  const toggle = (): void => m.toggle();
  trigger.addEventListener('click', toggle);
  return () => {
    unsubscribe();
    trigger.removeEventListener('click', toggle);
    chevron?.remove();
  };
};
