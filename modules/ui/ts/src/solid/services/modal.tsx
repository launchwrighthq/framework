/** @jsxImportSource solid-js */
// The open box of a Dialog, a Sheet and a FullScreen: the scrim, the panel with its head, and the body that
// scrolls. It mounts on open and unmounts on close.
import { createUniqueId, type JSX, onCleanup, onMount, Show } from 'solid-js';
import ChevronLeft from 'lucide-solid/icons/chevron-left';
import X from 'lucide-solid/icons/x';
import { LATE_FOCUS } from '../../services/focus.mts';
import type { DragDirection } from '../../services/gestures/directed-drag.mts';
import { bindModalDrag } from '../../services/modal-drag.mts';
import { prepareExit } from '../../services/modal-exit.mts';
import { watchScrolls } from '../../services/modal-scroll.mts';
import { createScrim } from '../../services/scrim.mts';
import { cx, useHostBack, useKitClass, useKitText } from './context.tsx';
import { createGuardedClose, createLayer, OverlayCloseContext } from './overlay-layer.tsx';

export interface ModalProps {
  component: 'dialog' | 'sheet' | 'full-screen';
  /** The modifiers of the root class. */
  modifiers: Array<string | undefined>;
  onClose: () => void;
  title: JSX.Element;
  description?: JSX.Element;
  role?: 'dialog' | 'alertdialog' | undefined;
  side?: string | undefined;
  exclusive?: boolean | undefined;
  closeButton: boolean;
  closeLabel?: string | undefined;
  /** Puts the close button after the content in the Tab order. It takes the first focus only when the content has no control. */
  closeLast?: boolean;
  /** Goes one step back in the overlay. It draws a back button, and the back button of the host calls it in place of the close. */
  onBack?: (() => void) | undefined;
  /** What fills the panel behind the content. */
  ground?: JSX.Element;
  /** Closes the overlay with a drag. Absent: no drag. The call gives the way that closes it. */
  closingWay?: (() => DragDirection | null) | undefined;
  class?: string | undefined;
  children?: JSX.Element;
}

export function Modal(props: ModalProps): JSX.Element {
  const k = useKitClass(props.component);
  const text = useKitText();
  const id = createUniqueId();
  let backdrop: HTMLDivElement | undefined;
  let panel: HTMLDivElement | undefined;
  let body: HTMLDivElement | undefined;
  const guarded = createGuardedClose(() => props.onClose());
  const scrim = createScrim(guarded.close);
  const onKeyDown = createLayer(
    () => true,
    guarded.close,
    () => panel,
    { modal: true, lock: true, focus: true, exclusive: () => props.exclusive ?? false },
  );

  useHostBack(() => (props.onBack ?? guarded.close)());
  onMount(() => {
    if (!backdrop || !panel || !body) return;
    onCleanup(watchScrolls(panel, body));
    onCleanup(prepareExit(backdrop, panel, body));
    if (props.closingWay) onCleanup(bindModalDrag(panel, () => props.closingWay?.() ?? null, guarded.close));
  });

  const CloseButton = (): JSX.Element => (
    <button type="button" class={k('close')} aria-label={props.closeLabel ?? text.close} onClick={guarded.close} {...(props.closeLast ? LATE_FOCUS : {})}>
      <X aria-hidden="true" />
    </button>
  );
  return (
    <div ref={backdrop} class={k('backdrop')} onPointerDown={scrim.onPointerDown} onClick={scrim.onClick}>
      <div
        ref={panel}
        role={props.role ?? 'dialog'}
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={props.description ? `${id}-description` : undefined}
        tabIndex={-1}
        data-side={props.side}
        class={cx(k('root', ...props.modifiers), props.class)}
        onKeyDown={onKeyDown}
      >
        <Show when={props.ground}>
          {(ground) => (
            <div class={k('ground')} aria-hidden="true">
              {ground()}
            </div>
          )}
        </Show>
        <div class={k('header')} data-lw-handle={props.closingWay ? '' : undefined}>
          <Show when={props.onBack}>
            <button type="button" class={k('back')} aria-label={text.back} onClick={() => props.onBack?.()} {...LATE_FOCUS}>
              <ChevronLeft aria-hidden="true" />
            </button>
          </Show>
          <h2 id={`${id}-title`} class={k('title')}>
            {props.title}
          </h2>
          <Show when={props.description}>
            <p id={`${id}-description`} class={k('description')}>
              {props.description}
            </p>
          </Show>
          <Show when={props.closeButton && !props.closeLast}>
            <CloseButton />
          </Show>
        </div>
        <div ref={body} class={k('body')}>
          <OverlayCloseContext.Provider value={guarded}>{props.children}</OverlayCloseContext.Provider>
        </div>
        <Show when={props.closeButton && props.closeLast}>
          <CloseButton />
        </Show>
      </div>
    </div>
  );
}
