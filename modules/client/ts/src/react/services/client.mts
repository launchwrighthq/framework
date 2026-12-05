// Store hooks of the React adapter: the store hook, the new-version notice and the update screen state.
import { createElement, type ReactNode, useSyncExternalStore } from 'react';
import type { UpdateGate, UpdateState } from '../../services/client-version.mts';
import { NOTICE_TEXT, type NewVersionNoticeProps, type ReleaseState, type ReleaseWatch } from '../../services/release.mts';
import type { Store } from '../../services/store.mts';

/** The value of a store, as a hook. */
export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** The new-version notice state of a release watch: `notice` is true while the notice shows. */
export function useNewVersion(watch: ReleaseWatch): ReleaseState {
  return useStore(watch);
}

/** The update screen state: `required` turns true after a `426 client.outdated` answer. */
export function useUpdateRequired(gate: UpdateGate): UpdateState {
  return useStore(gate);
}

/**
 * The new-version notice: a `role="status"` block with a reload button and a dismiss button. It
 * shows once per release (see `createReleaseWatch`).
 */
export function NewVersionNotice(props: NewVersionNoticeProps): ReactNode {
  const s = useNewVersion(props.watch);
  if (!s.notice) return null;
  const reload = props.onReload ?? (() => window.location.reload());
  return createElement(
    'div',
    { role: 'status', className: 'lw-new-version', 'data-release': s.latest },
    createElement('p', null, props.text ?? NOTICE_TEXT.text),
    createElement('button', { type: 'button', onClick: reload }, props.reloadLabel ?? NOTICE_TEXT.reload),
    createElement('button', { type: 'button', onClick: () => props.watch.dismiss() }, props.dismissLabel ?? NOTICE_TEXT.dismiss),
  );
}
