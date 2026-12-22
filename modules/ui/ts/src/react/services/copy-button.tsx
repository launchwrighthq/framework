/** @jsxImportSource react */
import { type ReactNode, useEffect } from 'react';
import Check from 'lucide-react/icons/check';
import Copy from 'lucide-react/icons/copy';
import { CopyMachine } from '../../services/machines/copy.mts';
import { cx, useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/copy-button.css';

export interface CopyButtonProps {
  text: string;
  /** The button label. Default "Copy". */
  label?: string | undefined;
  /** The label for 2 s after a copy. Default "Copied". */
  copiedLabel?: string | undefined;
  /** Writes the text. Default: `navigator.clipboard.writeText`. */
  copy?: (text: string) => Promise<void>;
  /** Called when the copy fails, for example to push an error toast. */
  onError?: (error: unknown) => void;
  className?: string;
}

/** A button that copies a text and says so for 2 s. Its click does not reach the parent elements. */
export function CopyButton({ text, label, copiedLabel, copy, onError, className }: CopyButtonProps): ReactNode {
  const k = useKitClass('copy-button');
  const m = useKitMachine({ text, copy, onError }, (p) => new CopyMachine(p));
  useEffect(() => () => m.stop(), [m]);
  const { copied } = m.state();
  return (
    <button
      type="button"
      className={cx(k('root', copied && 'copied'), className)}
      aria-live="polite"
      onClick={(event) => {
        // A copy never also acts on its parent, such as a table row that opens on click.
        event.stopPropagation();
        void m.copy();
      }}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {copied ? (copiedLabel ?? 'Copied') : (label ?? 'Copy')}
    </button>
  );
}
