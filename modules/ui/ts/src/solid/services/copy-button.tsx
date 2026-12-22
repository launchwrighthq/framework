/** @jsxImportSource solid-js */
import Check from 'lucide-solid/icons/check';
import Copy from 'lucide-solid/icons/copy';
import { onCleanup, Show, type JSX } from 'solid-js';
import { CopyMachine } from '../../services/machines/copy.mts';
import { cx, useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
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
  class?: string;
}

/** A button that copies a text and says so for 2 s. Its click does not reach the parent elements. */
export function CopyButton(props: CopyButtonProps): JSX.Element {
  const k = useKitClass('copy-button');
  const m = new CopyMachine(() => props);
  const state = bindKitMachine(m);
  const copied = () => state().copied;
  onCleanup(() => m.stop());
  return (
    <button
      type="button"
      class={cx(k('root', copied() && 'copied'), props.class)}
      aria-live="polite"
      onClick={(event) => {
        // A copy never also acts on its parent, such as a table row that opens on click.
        event.stopPropagation();
        void m.copy();
      }}
    >
      <Show when={copied()} fallback={<Copy aria-hidden="true" />}>
        <Check aria-hidden="true" />
      </Show>
      {copied() ? (props.copiedLabel ?? 'Copied') : (props.label ?? 'Copy')}
    </button>
  );
}
