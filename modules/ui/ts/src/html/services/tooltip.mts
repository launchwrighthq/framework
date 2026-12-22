// `data-lw="tooltip"`: a trigger and the bubble that describes it.
import { TooltipMachine } from '../../services/machines/overlay.mts';
import { MENU_TIP_GAP } from '../../services/menu-dom.mts';
import { type PlacementOptions, placePanel, TOOLTIP_GAP } from '../../services/placement.mts';
import { type Binder, choice, idOf, KitMarkupError, part, SIDES, uniqueId } from './markup.mts';
import { setAttributes } from './view.mts';

/** An overflow text shows its tooltip only while the text is cut. */
function condition(trigger: Element): (() => boolean) | undefined {
  return trigger.matches('.lw-overflow-text') ? () => trigger.scrollWidth > trigger.clientWidth : undefined;
}

/** What an open tooltip does: it stands at its trigger and hides on a press outside and on Escape. */
function showBubble(root: Element, trigger: Element, bubble: HTMLElement, m: TooltipMachine, placement: PlacementOptions): () => void {
  const outside = (event: Event): void => {
    if (event.target instanceof Node && !root.contains(event.target)) m.hide();
  };
  // The pointer can open a tooltip while the focus is elsewhere, so the trigger alone misses the key.
  const onKeyDown = (event: KeyboardEvent): void => void m.key(event.key);
  bubble.hidden = false;
  const unplace = placePanel(trigger, bubble, placement);
  document.addEventListener('pointerdown', outside);
  document.addEventListener('keydown', onKeyDown, true);
  return () => {
    document.removeEventListener('pointerdown', outside);
    document.removeEventListener('keydown', onKeyDown, true);
    unplace();
    bubble.hidden = true;
  };
}

export const bindTooltip: Binder = (root) => {
  const bubble = part(root, '.lw-tooltip__bubble');
  const trigger = root.firstElementChild;
  if (!(trigger instanceof HTMLElement) || trigger === bubble) throw new KitMarkupError(root, 'the trigger must be the first child');
  const inMenu = trigger.matches('.lw-menu__item');
  const placement: PlacementOptions = { side: choice(root, 'side', SIDES) ?? (inMenu ? 'right' : 'top'), align: 'center', gap: inMenu ? MENU_TIP_GAP : TOOLTIP_GAP };
  const m = new TooltipMachine(() => condition(trigger));
  let hide: (() => void) | null = null;
  setAttributes(bubble, { role: 'tooltip', hidden: true });
  trigger.setAttribute('aria-describedby', idOf(bubble, uniqueId()));
  const unsubscribe = m.subscribe(() => {
    if (m.state().open) hide ??= showBubble(root, trigger, bubble, m, placement);
    else {
      hide?.();
      hide = null;
    }
  });
  const off = new AbortController();
  const { signal } = off;
  trigger.addEventListener('focusin', m.show, { signal });
  trigger.addEventListener('focusout', m.hide, { signal });
  trigger.addEventListener('mouseenter', m.show, { signal });
  trigger.addEventListener('mouseleave', m.leave, { signal });
  root.addEventListener('pointerover', (event) => m.pointer(event.pointerType), { signal });
  root.addEventListener('pointerout', (event) => m.pointer(event.pointerType), { signal });
  root.addEventListener('pointerdown', (event) => m.press(event.pointerType), { signal });
  root.addEventListener('click', () => m.tap(), { signal });
  return () => {
    m.hide();
    unsubscribe();
    off.abort();
  };
};
