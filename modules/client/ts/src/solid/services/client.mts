// Store signals of the Solid adapter: the store hook, the new-version notice and the update screen state.
import { type Accessor, createSignal, type JSX, onCleanup } from 'solid-js';
import type { UpdateGate, UpdateState } from '../../services/client-version.mts';
import { NOTICE_TEXT, type NewVersionNoticeProps, type ReleaseState, type ReleaseWatch } from '../../services/release.mts';
import type { Store } from '../../services/store.mts';

/** A signal of a store. Call it inside a component or a root: it unsubscribes on cleanup. */
export function useStore<T>(store: Store<T>): Accessor<T> {
  const [value, setValue] = createSignal(store.get(), { equals: false });
  onCleanup(store.subscribe((next) => setValue(() => next)));
  return value;
}

/** The new-version notice state of a release watch: `notice` is true while the notice shows. */
export function useNewVersion(watch: ReleaseWatch): Accessor<ReleaseState> {
  return useStore(watch);
}

/** The update screen state: `required` turns true after a `426 client.outdated` answer. */
export function useUpdateRequired(gate: UpdateGate): Accessor<UpdateState> {
  return useStore(gate);
}

function noticeButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

/**
 * The new-version notice: a `role="status"` block with a reload button and a dismiss button. It
 * shows once per release (see `createReleaseWatch`).
 */
export function NewVersionNotice(props: NewVersionNoticeProps): JSX.Element {
  const state = useNewVersion(props.watch);
  const view = (): HTMLElement | null => {
    const s = state();
    if (!s.notice) return null;
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.className = 'lw-new-version';
    box.dataset.release = s.latest ?? '';
    const text = document.createElement('p');
    text.textContent = props.text ?? NOTICE_TEXT.text;
    box.append(
      text,
      noticeButton(props.reloadLabel ?? NOTICE_TEXT.reload, props.onReload ?? (() => window.location.reload())),
      noticeButton(props.dismissLabel ?? NOTICE_TEXT.dismiss, () => props.watch.dismiss()),
    );
    return box;
  };
  return view as unknown as JSX.Element;
}
