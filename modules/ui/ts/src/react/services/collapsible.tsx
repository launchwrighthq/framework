/** @jsxImportSource react */
import { type ReactNode, useId, useState } from 'react';
import ChevronRight from 'lucide-react/icons/chevron-right';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/collapsible.css';

export interface CollapsibleProps {
  title: ReactNode;
  /** At the right end of the header, such as a count badge. It is part of the button, so it holds no control. */
  end?: ReactNode;
  children?: ReactNode;
  /** The state when the parent owns it. */
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  className?: string | undefined;
}

/** A section that folds: a header button with a chevron, and a panel that shows while it is open. */
export function Collapsible({ title, end, children, open, defaultOpen, onOpenChange, className }: CollapsibleProps): ReactNode {
  const k = useKitClass('collapsible');
  const id = useId();
  const [own, setOwn] = useState(defaultOpen ?? false);
  const shown = open ?? own;
  const toggle = (): void => {
    setOwn(!shown);
    onOpenChange?.(!shown);
  };
  return (
    <div className={cx(k('root'), className)}>
      <button type="button" className={k('trigger')} aria-expanded={shown ? 'true' : 'false'} aria-controls={`${id}-panel`} onClick={toggle}>
        <ChevronRight className={k('chevron')} aria-hidden="true" />
        <span className={k('title')}>{title}</span>
        {end ? <span className={k('end')}>{end}</span> : null}
      </button>
      <div id={`${id}-panel`} className={k('panel')} hidden={!shown}>
        <div className={k('body')}>{children}</div>
      </div>
    </div>
  );
}
