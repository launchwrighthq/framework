// `<form data-lw-confirm="Delete 3 rows?">`: the kit confirm dialog stands between the submit and
// the page. It has the markup of `ConfirmDialog`.
import { type Binder, classesOf, type HtmlText, KitMarkupError, uniqueId } from './markup.mts';
import { type OpenModal, openModal } from './modal.mts';
import { h, patch, render, type ViewNode } from './view.mts';

const k = classesOf('confirm');

function phraseField(id: string, label: string, onText: (text: string) => void): ViewNode {
  const input = classesOf('input');
  const field = h('input', { id, class: input('field'), autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }, [], {
    input: (event) => onText((event.target as HTMLInputElement).value),
  });
  return h('div', { class: input('root') }, [h('label', { class: input('label'), for: id }, [label]), h('span', { class: input('control') }, [field])]);
}

function button(look: string, label: string, disabled: boolean, click: () => void): ViewNode {
  return h('button', { type: 'button', class: classesOf('button')('root', look, 'md'), disabled }, [label], { click });
}

interface Question {
  form: Element;
  text: HtmlText;
  onCancel: () => void;
  onConfirm: () => void;
}

function ask({ form, text, onCancel, onConfirm }: Question): OpenModal {
  const phrase = form.getAttribute('data-lw-confirm-phrase') ?? '';
  const look = form.hasAttribute('data-lw-danger') ? 'danger' : 'primary';
  const label = form.getAttribute('data-lw-confirm-label') ?? text.confirm;
  const field = uniqueId();
  const box = render(h('div', { class: k('root') }));
  const draw = (typed: string): void =>
    patch(box, [
      phrase === '' ? null : phraseField(field, text.typeToConfirm(phrase), draw),
      h('div', { class: `${classesOf('dialog')('footer')} ${k('actions')}` }, [
        button('ghost', text.cancel, false, onCancel),
        button(look, label, typed !== phrase, onConfirm),
      ]),
    ]);
  draw('');
  return openModal({
    component: 'dialog',
    role: 'alertdialog',
    modifiers: ['md'],
    title: form.getAttribute('data-lw-confirm') ?? '',
    description: form.getAttribute('data-lw-confirm-text') || undefined,
    content: [box],
    mount: (backdrop) => form.after(backdrop),
    onClose: onCancel,
  });
}

export const bindConfirm: Binder = (form, { text }) => {
  if (!(form instanceof HTMLFormElement)) throw new KitMarkupError(form, 'data-lw-confirm belongs on a <form>');
  if (!form.getAttribute('data-lw-confirm')) throw new KitMarkupError(form, 'data-lw-confirm must hold the question');
  let modal: OpenModal | null = null;
  let confirmed = false;
  const close = (): void => {
    void modal?.close();
    modal = null;
  };
  const send = (submitter: HTMLElement | null): void => {
    close();
    confirmed = true;
    try {
      form.requestSubmit(submitter);
    } finally {
      confirmed = false;
    }
  };
  const onSubmit = (event: SubmitEvent): void => {
    if (confirmed) return;
    event.preventDefault();
    // The submit handlers of the page run once, after the answer.
    event.stopImmediatePropagation();
    modal ??= ask({ form, text, onCancel: close, onConfirm: () => send(event.submitter) });
  };
  form.addEventListener('submit', onSubmit, { capture: true });
  return () => {
    close();
    form.removeEventListener('submit', onSubmit, { capture: true });
  };
};
