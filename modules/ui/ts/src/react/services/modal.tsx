/** @jsxImportSource react */
// The open box of a Dialog and of a Sheet: the scrim, the panel with its head, and the body that
// scrolls. It mounts on open and unmounts on close.
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import X from 'lucide-react/icons/x';
import { LATE_FOCUS } from '../../services/focus.mts';
import { prepareExit } from '../../services/modal-exit.mts';
import { watchScrolls } from '../../services/modal-scroll.mts';
import { createScrim } from '../../services/scrim.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { OverlayCloseContext, useGuardedClose, useLayer } from './overlay-layer.tsx';

export interface ModalProps {
  component: 'dialog' | 'sheet';
  /** The modifiers of the root class. */
  modifiers: Array<string | undefined>;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  role?: 'dialog' | 'alertdialog' | undefined;
  side?: string | undefined;
  exclusive?: boolean | undefined;
  closeButton: boolean;
  closeLabel?: string | undefined;
  /** Puts the close button after the content in the Tab order. It takes the first focus only when the content has no control. */
  closeLast?: boolean;
  className?: string | undefined;
  children?: ReactNode;
}

export function Modal(props: ModalProps): ReactNode {
  const { component, title, description, children } = props;
  const k = useKitClass(component);
  const text = useKitText();
  const id = useId();
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const guarded = useGuardedClose(props.onClose);
  const [scrim] = useState(() => createScrim(guarded.close));
  const onKeyDown = useLayer(guarded.close, panel, { open: true, modal: true, lock: true, focus: true, exclusive: props.exclusive ?? false });

  useLayoutEffect(() => {
    if (!backdrop.current || !panel.current || !body.current) return undefined;
    const unwatch = watchScrolls(panel.current, body.current);
    const exit = prepareExit(backdrop.current, panel.current, body.current);
    return () => {
      unwatch();
      exit();
    };
  }, []);

  const closeButton = props.closeButton ? (
    <button type="button" className={k('close')} aria-label={props.closeLabel ?? text.close} onClick={guarded.close} {...(props.closeLast ? LATE_FOCUS : {})}>
      <X aria-hidden="true" />
    </button>
  ) : null;
  return (
    <div ref={backdrop} className={k('backdrop')} onPointerDown={scrim.onPointerDown} onClick={scrim.onClick}>
      <div
        ref={panel}
        role={props.role ?? 'dialog'}
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-description` : undefined}
        tabIndex={-1}
        data-side={props.side}
        className={cx(k('root', ...props.modifiers), props.className)}
        onKeyDown={onKeyDown}
      >
        <div className={k('header')}>
          <h2 id={`${id}-title`} className={k('title')}>
            {title}
          </h2>
          {description ? (
            <p id={`${id}-description`} className={k('description')}>
              {description}
            </p>
          ) : null}
          {props.closeLast ? null : closeButton}
        </div>
        <div ref={body} className={k('body')}>
          <OverlayCloseContext.Provider value={guarded}>{children}</OverlayCloseContext.Provider>
        </div>
        {props.closeLast ? closeButton : null}
      </div>
    </div>
  );
}
