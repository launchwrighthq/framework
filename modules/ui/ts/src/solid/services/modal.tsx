/** @jsxImportSource solid-js */
// The open box of a Dialog and of a Sheet: the scrim, the panel with its head, and the body that
// scrolls. It mounts on open and unmounts on close.
import { createUniqueId, type JSX, onCleanup, onMount, Show } from 'solid-js';
import X from 'lucide-solid/icons/x';
import { LATE_FOCUS } from '../../services/focus.mts';
import { prepareExit } from '../../services/modal-exit.mts';
import { watchScrolls } from '../../services/modal-scroll.mts';
import { createScrim } from '../../services/scrim.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { createGuardedClose, createLayer, OverlayCloseContext } from './overlay-layer.tsx';

export interface ModalProps {
  component: 'dialog' | 'sheet';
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

  onMount(() => {
    if (!backdrop || !panel || !body) return;
    onCleanup(watchScrolls(panel, body));
    onCleanup(prepareExit(backdrop, panel, body));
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
        <div class={k('header')}>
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
