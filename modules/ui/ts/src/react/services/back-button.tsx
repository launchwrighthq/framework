/** @jsxImportSource react */
import type { ReactNode } from 'react';
import ChevronLeft from 'lucide-react/icons/chevron-left';
import { cx, useHostBack, useKitClass, useKitText } from './context.tsx';
import '../../services/kit-css/back-button.css';

export interface BackButtonProps {
  /** Goes back. The button calls it, and so does the back button of the host while this one is on the page. */
  onBack: () => void;
  /** The accessible name. Default `back` of the kit text: `Back`. */
  label?: string | undefined;
  /** `disc` draws a round ground under the arrow, such as over a picture. Default `plain`. */
  look?: 'plain' | 'disc' | undefined;
  className?: string | undefined;
}

/** The way back from a page: one arrow in a touch target of `--lw-hit`. It points right in a right-to-left page. */
export function BackButton({ onBack, label, look, className }: BackButtonProps): ReactNode {
  const k = useKitClass('back-button');
  const text = useKitText();
  useHostBack(onBack);
  return (
    <button type="button" className={cx(k('root', look === 'disc' && 'disc'), className)} aria-label={label ?? text.back} onClick={() => onBack()}>
      <ChevronLeft aria-hidden="true" />
    </button>
  );
}
