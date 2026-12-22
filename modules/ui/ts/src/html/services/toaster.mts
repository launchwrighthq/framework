// `window.lw.toast` and its region, with the markup of `Toaster`. The page has one toast store and
// one region, for every root that is bound.
import { TOAST_ID_ATTRIBUTE, type ToastItem, ToasterMachine } from '../../services/machines/toaster.mts';
import { hasOpenOverlay, subscribeOverlays } from '../../services/overlay-stack.mts';
import { createToastStore, type ToastInput, type ToastStore, type ToastTone } from '../../services/toasts.mts';
import { icon, type IconName } from './icons.mts';
import { classesOf, type HtmlText } from './markup.mts';
import { h, patch, render, type ViewNode } from './view.mts';

/** The toast of `window.lw.toast`: the fields of a kit toast, with its sentence in `text`. */
export interface ToastRequest extends Omit<ToastInput, 'message'> {
  text: string;
}

/** What the binding puts on `window.lw`. */
export interface LwGlobal {
  /** Shows a toast and returns its id. */
  toast: (request: ToastRequest) => string;
}

declare global {
  interface Window {
    lw?: LwGlobal;
  }
}

const k = classesOf('toast');
const ICONS: Record<ToastTone, IconName> = { neutral: 'bell', info: 'info', success: 'circle-check', warning: 'triangle-exclamation-point', error: 'circle-x' };

function toastCard({ toast, leaving }: ToastItem, m: ToasterMachine, text: HtmlText): ViewNode {
  const { id, tone, action, busy } = toast;
  return h(
    'div',
    {
      key: id,
      class: k('root', tone, toast.persistent && 'persistent', leaving && 'leaving'),
      role: tone === 'error' || tone === 'warning' ? 'alert' : 'status',
      'data-key': toast.key,
      [TOAST_ID_ATTRIBUTE]: id,
    },
    [
      h('span', { class: k('icon'), 'aria-hidden': 'true' }, [busy ? h('span', { class: classesOf('spinner')('root', 'sm'), role: 'status', 'aria-label': text.loading }) : icon(ICONS[tone])]),
      h('span', { class: k('text') }, [h('span', { class: k('message') }, [toast.message]), toast.detail === null ? null : h('span', { class: k('detail') }, [toast.detail])]),
      action === null ? null : h('button', { type: 'button', class: k('action') }, [action.label], { click: () => m.act(id) }),
      busy ? null : h('button', { type: 'button', class: k('close'), 'aria-label': text.dismiss }, [icon('x')], { click: () => m.dismiss(id) }),
    ],
  );
}

/** Puts the region at the end of the page and `toast` on `window.lw`. The returned call takes both away. */
function mountToaster(text: HtmlText): () => void {
  const store: ToastStore = createToastStore();
  const m = new ToasterMachine(() => store);
  const region = render(h('section', { 'aria-label': text.notifications }));
  const draw = (): void => {
    region.className = k('region', hasOpenOverlay() && 'clear');
    patch(region, m.state().items.map((item) => toastCard(item, m, text)));
  };
  draw();
  document.body.append(region);
  const stops = [m.subscribe(draw), subscribeOverlays(draw), m.watch(region)];
  const own: LwGlobal = { ...window.lw, toast: ({ text: message, ...input }) => store.push({ ...input, message }) };
  window.lw = own;
  return () => {
    for (const { id } of store.list()) store.dismiss(id);
    for (const stop of stops) stop();
    region.remove();
    if (window.lw === own) delete window.lw;
  };
}

let mounted: { users: number; unmount: () => void } | null = null;

/** Mounts the region for the first caller and unmounts it after the last release. The words of the first caller count. */
export function holdToaster(text: HtmlText): () => void {
  mounted ??= { users: 0, unmount: mountToaster(text) };
  const own = mounted;
  own.users += 1;
  return () => {
    own.users -= 1;
    if (own.users > 0) return;
    own.unmount();
    mounted = null;
  };
}
