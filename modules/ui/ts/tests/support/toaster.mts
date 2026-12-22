// The store and the close log that the Toaster cases of both kits share with their tests.
import { createToastStore, type ToastStore } from '../../src/services/toasts.mts';

export const toasterCase: { store: ToastStore; closed: string[] } = { store: createToastStore(), closed: [] };

export function resetToasterCase(): void {
  toasterCase.store = createToastStore({ max: 5 });
  toasterCase.closed = [];
}
