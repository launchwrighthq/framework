/** @jsxImportSource solid-js */
// The parts that several Solid screens use: the 6-digit code input, the live regions, the
// resend countdown, the QR code and the recovery code list.
import { BlockSkeleton, Button, Checkbox } from '@launchwrighthq/ui/solid';
import { type Accessor, createMemo, createSignal, For, getOwner, Index, onCleanup, onMount, runWithOwner, Show, type JSX } from 'solid-js';
import type { CodeInputFields, DialogActionsFields, ScreenMachine } from '../machines/machine.mts';
import type { AuthTranslate } from '../messages.mts';
import { qrSvg } from '../qr.mts';
import { CODE_LENGTH, copyText, digitsOf, download, placeDigits, recoveryFile } from '../screens.mts';

/**
 * Binds a screen machine and mounts it. Gives its state as an object whose fields are memos, so a
 * view part runs again only when the field that it reads changes.
 */
export function bindMachine<S extends object>(machine: ScreenMachine<S>): Readonly<S> {
  const [state, setState] = createSignal(machine.state(), { equals: false });
  const owner = getOwner();
  const fields = new Map<PropertyKey, Accessor<unknown>>();
  onCleanup(machine.subscribe(() => setState(() => machine.state())));
  onMount(() => onCleanup(machine.mount()));
  const field = (key: PropertyKey): Accessor<unknown> => {
    const known = fields.get(key);
    if (known !== undefined) return known;
    const made = runWithOwner(owner, () => createMemo(() => state()[key as keyof S])) as Accessor<unknown>;
    fields.set(key, made);
    return made;
  };
  return new Proxy({} as S, { get: (_target, key) => field(key)() });
}

/** The height of one row of a session or device list. */
const ROW_HEIGHT = '3.5rem';

/** Two placeholder rows while a list loads. */
export function Loading(props: { show: boolean }): JSX.Element {
  return (
    <Show when={props.show}>
      <BlockSkeleton height={ROW_HEIGHT} />
      <BlockSkeleton height={ROW_HEIGHT} />
    </Show>
  );
}

/** The error region: `role="alert"`, so a screen reader reads a new error at once. It stays in the DOM while empty. */
export function Alert(props: { text: string | undefined; id?: string }): JSX.Element {
  return (
    <p id={props.id} class="lw-auth__error" role="alert" aria-live="assertive">
      {props.text ?? ''}
    </p>
  );
}

/** The status region: `role="status"`, read when the reader is idle. */
export function Status(props: { text: string | undefined }): JSX.Element {
  return (
    <p class="lw-auth__status" role="status" aria-live="polite">
      {props.text ?? ''}
    </p>
  );
}

/** A heading that takes the focus when its screen step starts. */
export function Heading(props: { children: JSX.Element; ref?: (el: HTMLHeadingElement) => void }): JSX.Element {
  return (
    <h1 class="lw-auth__title" tabIndex={-1} ref={props.ref}>
      {props.children}
    </h1>
  );
}

export interface CodeInputProps extends CodeInputFields {
  /** Gives the fieldset, so the screen can focus the first input. */
  ref?: (el: HTMLFieldSetElement) => void;
}

/**
 * Six one-digit inputs. A digit moves the focus on, Backspace on an empty input goes back, the
 * arrow keys move, and a paste or an autofill of the whole code fills every input.
 */
export function CodeInput(props: CodeInputProps): JSX.Element {
  const inputs: HTMLInputElement[] = [];
  const put = (index: number, text: string) => {
    const { digits, focus } = placeDigits(props.digits, index, text);
    props.onDigits(digits);
    digits.forEach((d, i) => {
      const el = inputs[i];
      if (el !== undefined && el.value !== d) el.value = d;
    });
    inputs[focus]?.focus();
    if (digits.every((d) => d !== '')) props.onComplete?.(digits.join(''));
  };
  const clear = (index: number) => {
    const digits = [...props.digits];
    digits[index] = '';
    props.onDigits(digits);
  };
  const onInput = (index: number, el: HTMLInputElement) => {
    const d = digitsOf(el.value);
    if (d === '') {
      el.value = '';
      clear(index);
      return;
    }
    put(index, d.length >= CODE_LENGTH ? d : d.slice(-1));
  };
  const onKeyDown = (index: number, event: KeyboardEvent) => {
    const el = event.currentTarget as HTMLInputElement;
    if (event.key === 'Backspace' && el.value === '' && index > 0) {
      event.preventDefault();
      clear(index - 1);
      const prev = inputs[index - 1];
      if (prev !== undefined) {
        prev.value = '';
        prev.focus();
      }
    } else if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      inputs[index - 1]?.focus();
    } else if (event.key === 'ArrowRight' && index < CODE_LENGTH - 1) {
      event.preventDefault();
      inputs[index + 1]?.focus();
    }
  };
  const onPaste = (index: number, event: ClipboardEvent) => {
    event.preventDefault();
    put(index, event.clipboardData?.getData('text') ?? '');
  };
  return (
    <fieldset class="lw-auth__code" ref={props.ref} disabled={props.disabled} aria-describedby={props.describedBy}>
      <legend>{props.legend}</legend>
      <Index each={props.digits}>
        {(digit, index) => (
          <input
            ref={(el) => (inputs[index] = el)}
            class="lw-auth__digit"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autocomplete={index === 0 ? 'one-time-code' : 'off'}
            autofocus={props.autofocus === true && index === 0}
            aria-label={props.t('auth.code.digit', { index: index + 1 })}
            aria-invalid={props.invalid ? 'true' : undefined}
            value={digit()}
            onFocus={(e) => e.currentTarget.select()}
            onInput={(e) => onInput(index, e.currentTarget)}
            onKeyDown={(e) => onKeyDown(index, e)}
            onPaste={(e) => onPaste(index, e)}
          />
        )}
      </Index>
    </fieldset>
  );
}

/** The buttons of a dialog: the action, then Cancel. */
export function DialogActions(props: DialogActionsFields): JSX.Element {
  return (
    <div class="lw-auth__actions">
      <Button type={props.submit ? 'submit' : undefined} variant={props.danger ? 'danger' : undefined} loading={props.loading} disabled={props.disabled} onClick={() => props.onAction?.()}>
        {props.label}
      </Button>
      <Button variant="ghost" onClick={() => props.onCancel()}>
        {props.cancel}
      </Button>
    </div>
  );
}

/** Focuses the first enabled input of a code fieldset. */
export function focusFirst(el: HTMLElement | undefined): void {
  el?.querySelector<HTMLInputElement>('input:not([disabled])')?.focus();
}

/** The QR code of an `otpauth://` URI as an SVG image with a text label. */
export function QrCode(props: { uri: string; label: string }): JSX.Element {
  const svg = () => qrSvg(props.uri);
  return (
    <svg class="lw-auth__qr" role="img" aria-label={props.label} viewBox={svg().viewBox} shape-rendering="crispEdges" data-lw-volatile>
      <path d={svg().path} />
    </svg>
  );
}

/** The recovery codes, shown once: copy, download, and "I saved the codes" before Done. */
export function CodesPanel(props: { codes: string[]; t: AuthTranslate; onDone: () => void; fileName?: string }): JSX.Element {
  const [saved, setSaved] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const copy = async () => setCopied(await copyText(recoveryFile(props.codes)));
  return (
    <div class="lw-auth__form">
      <p class="lw-auth__intro">{props.t('auth.recovery.intro')}</p>
      <ul class="lw-auth__codes" aria-label={props.t('auth.recovery.list')}>
        <For each={props.codes}>{(code) => <li>{code}</li>}</For>
      </ul>
      <div class="lw-auth__actions">
        <Button variant="secondary" onClick={() => void copy()}>
          {props.t('auth.recovery.copy')}
        </Button>
        <Button variant="secondary" onClick={() => download(props.fileName ?? 'recovery-codes.txt', recoveryFile(props.codes))}>
          {props.t('auth.recovery.download')}
        </Button>
      </div>
      <Status text={copied() ? props.t('auth.common.copied') : undefined} />
      <Checkbox label={props.t('auth.recovery.saved')} checked={saved()} onChange={(e) => setSaved(e.currentTarget.checked)} />
      <Button disabled={!saved()} onClick={() => props.onDone()}>
        {props.t('auth.common.done')}
      </Button>
    </div>
  );
}
