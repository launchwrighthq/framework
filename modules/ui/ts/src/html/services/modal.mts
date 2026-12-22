// The open box of a dialog and of a sheet: the scrim, the panel with its head, and the body that
// scrolls. It has the markup and the open and close work of the modal of the kits.
import { focusFirst, focusInOtherModal, LATE_FOCUS, onLostKey } from '../../services/focus.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { lostOverlayKey, overlayKey } from '../../services/machines/overlay.mts';
import { prepareExit } from '../../services/modal-exit.mts';
import { watchScrolls } from '../../services/modal-scroll.mts';
import { trackOverlay } from '../../services/overlay-stack.mts';
import { createScrim } from '../../services/scrim.mts';
import { lockScroll } from '../../services/scroll-lock.mts';
import { icon } from './icons.mts';
import { asksClose, classesOf, uniqueId } from './markup.mts';
import { h, render, type ViewNode } from './view.mts';

export interface ModalOptions {
  component: 'dialog' | 'sheet';
  title: string;
  description?: string | undefined;
  role?: 'dialog' | 'alertdialog' | undefined;
  /** The modifiers of the root class, such as the size. */
  modifiers: ReadonlyArray<string | undefined>;
  /** The edge of a sheet. */
  side?: string | undefined;
  /** More classes of the panel. */
  className?: string | undefined;
  /** The name of the close button. Undefined draws no button. */
  closeLabel?: string | undefined;
  content: readonly Node[];
  /** Puts the scrim into the document. */
  mount: (backdrop: HTMLElement) => void;
  /** Escape, the scrim, the close button and a `data-lw-close` control call it. The caller then calls `close`. */
  onClose: () => void;
}

export interface OpenModal {
  /** Holds the content. It keeps the content until the exit motion ends. */
  body: HTMLElement;
  /** Closes the box and gives the focus back. The promise settles after the exit motion. */
  close: () => Promise<void>;
}

function headerOf(options: ModalOptions, id: string, closeButton: ViewNode | null): ViewNode {
  const k = classesOf(options.component);
  return h('div', { class: k('header') }, [
    h('h2', { id: `${id}-title`, class: k('title') }, [options.title]),
    options.description === undefined ? null : h('p', { id: `${id}-description`, class: k('description') }, [options.description]),
    closeButton,
  ]);
}

function buildModal(options: ModalOptions): { backdrop: HTMLElement; panel: HTMLElement; body: HTMLElement } {
  const { component, onClose } = options;
  const k = classesOf(component);
  const id = uniqueId();
  const scrim = createScrim(onClose);
  // The dialog has its close button after the content in the Tab order, and the sheet before it.
  const last = component === 'dialog';
  const closeButton =
    options.closeLabel === undefined
      ? null
      : h('button', { type: 'button', class: k('close'), 'aria-label': options.closeLabel, ...(last ? LATE_FOCUS : {}) }, [icon('x')], { click: onClose });
  const panel = render(
    h(
      'div',
      {
        role: options.role ?? 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': `${id}-title`,
        'aria-describedby': options.description === undefined ? undefined : `${id}-description`,
        tabindex: -1,
        'data-side': options.side,
        class: [k('root', ...options.modifiers), options.className].filter(Boolean).join(' '),
      },
      [headerOf(options, id, last ? null : closeButton)],
      {
        keydown: (event) => applyKey(event, overlayKey(event, onClose, panel, { modal: true })),
        click: (event) => {
          if (asksClose(event.target, panel)) onClose();
        },
      },
    ),
  );
  const body = render(h('div', { class: k('body') }));
  body.append(...options.content);
  panel.append(body);
  if (last && closeButton !== null) panel.append(render(closeButton));
  const backdrop = render(h('div', { class: k('backdrop') }, [], { pointerdown: scrim.onPointerDown, click: scrim.onClick }));
  backdrop.append(panel);
  return { backdrop, panel, body };
}

/** Settles when `prepareExit` has played the exit motion of `backdrop` and has taken it out. */
async function exitEnd(backdrop: HTMLElement): Promise<void> {
  // The motion starts in a microtask that was queued before this one.
  await Promise.resolve();
  if (backdrop.isConnected) await Promise.allSettled(backdrop.getAnimations().map((animation) => animation.finished));
}

export function openModal(options: ModalOptions): OpenModal {
  const { onClose } = options;
  const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const { backdrop, panel, body } = buildModal(options);
  options.mount(backdrop);
  const unwatch = watchScrolls(panel, body);
  const exit = prepareExit(backdrop, panel, body);
  const untrack = trackOverlay(onClose);
  const release = lockScroll();
  focusFirst(panel);
  const unlisten = onLostKey(document, (event) => applyKey(event, lostOverlayKey(event, onClose, panel)));
  return {
    body,
    close: () => {
      unwatch();
      exit();
      backdrop.remove();
      unlisten();
      untrack();
      release();
      if (!focusInOtherModal(document, panel)) returnTo?.focus();
      return exitEnd(backdrop);
    },
  };
}
