// `<dialog data-lw="dialog">` and `<dialog data-lw="sheet">`. The browser hides a closed `<dialog>`,
// so the content shows only in the kit box, and also when no script runs.
import { type Binder, choice, KitMarkupError, SIDES } from './markup.mts';
import { type ModalOptions, type OpenModal, openModal } from './modal.mts';

const DIALOG_SIZES = ['sm', 'md', 'lg', 'xl', '2xl'] as const;
const SHEET_SIZES = [...DIALOG_SIZES, '3xl'] as const;

/** The open call of each bound dialog and sheet, for the `data-lw-open` buttons. */
const openers = new WeakMap<Element, () => void>();

type Look = Pick<ModalOptions, 'component' | 'modifiers' | 'side' | 'role' | 'closeLabel'>;

function dialogLook(host: Element, closeLabel: string): Look {
  const alert = host.getAttribute('role') === 'alertdialog';
  return { component: 'dialog', modifiers: [choice(host, 'size', DIALOG_SIZES) ?? 'lg'], role: alert ? 'alertdialog' : 'dialog', closeLabel: alert ? undefined : closeLabel };
}

function sheetLook(host: Element, closeLabel: string): Look {
  const side = choice(host, 'side', SIDES) ?? 'right';
  const size = choice(host, 'size', SHEET_SIZES) ?? 'md';
  const wide = side === 'top' || side === 'bottom';
  return { component: 'sheet', side, modifiers: [side, wide ? undefined : size], closeLabel };
}

const bindModal =
  (lookOf: (host: Element, closeLabel: string) => Look): Binder =>
  (host, { text }) => {
    const title = host.getAttribute('data-lw-title');
    if (host.localName !== 'dialog') throw new KitMarkupError(host, 'the element must be a <dialog>');
    if (!title) throw new KitMarkupError(host, 'data-lw-title must hold the title');
    const look = lookOf(host, text.close);
    let modal: OpenModal | null = null;
    /** The body of a closed box that still plays its exit motion with the content in it. */
    let leaving: HTMLElement | null = null;

    const bringHome = (body: HTMLElement): void => {
      if (leaving !== body) return;
      host.append(...body.childNodes);
      leaving = null;
    };
    const close = (): void => {
      if (modal === null) return;
      const { body, close: leave } = modal;
      modal = null;
      leaving = body;
      void leave().then(() => bringHome(body));
    };
    const open = (): void => {
      if (modal !== null) return;
      const content = [...(leaving ?? host).childNodes];
      leaving = null;
      const description = host.getAttribute('data-lw-description') || undefined;
      modal = openModal({ ...look, title, description, className: host.className, content, mount: (backdrop) => host.after(backdrop), onClose: close });
    };
    openers.set(host, open);
    return () => {
      close();
      if (leaving !== null) bringHome(leaving);
      openers.delete(host);
    };
  };

export const bindDialog: Binder = bindModal(dialogLook);
export const bindSheet: Binder = bindModal(sheetLook);

/** A `data-lw-open` control. It finds the dialog on the press, so the dialog can come into the page later. */
export const bindOpener: Binder = (control) => {
  const press = (event: Event): void => {
    event.preventDefault();
    const id = control.getAttribute('data-lw-open') ?? '';
    const target = document.getElementById(id);
    const open = target === null ? undefined : openers.get(target);
    if (open === undefined) throw new KitMarkupError(control, `no bound dialog or sheet has the id ${JSON.stringify(id)}`);
    open();
  };
  control.setAttribute('aria-haspopup', 'dialog');
  control.addEventListener('click', press);
  return () => control.removeEventListener('click', press);
};
