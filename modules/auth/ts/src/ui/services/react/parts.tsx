/** @jsxImportSource react */
// The parts that several React screens use: the 6-digit code input, the live regions, the
// resend countdown, the QR code and the recovery code list.
import { BlockSkeleton, Button, Checkbox } from '@launchwrighthq/ui/react';
import { type ClipboardEvent, type KeyboardEvent, type ReactNode, type Ref, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CodeInputFields, DialogActionsFields, ScreenMachine } from '../machines/machine.mts';
import type { AuthTranslate } from '../messages.mts';
import { qrSvg } from '../qr.mts';
import { CODE_LENGTH, copyText, digitsOf, download, placeDigits, recoveryFile } from '../screens.mts';

/**
 * Binds a screen machine: one machine per mount that reads the latest props, a render on each
 * change, and the mount of the machine. An unexpected failure throws in the next render.
 */
export function useMachine<P, M extends ScreenMachine<object>>(props: P, make: (props: () => P) => M): M {
  const latest = useRef(props);
  latest.current = props;
  const [crash, setCrash] = useState<{ err: unknown }>();
  const [machine] = useState(() => {
    const m = make(() => latest.current);
    m.crash = (err) => setCrash({ err });
    return m;
  });
  useSyncExternalStore(machine.subscribe, machine.state, machine.state);
  useEffect(() => machine.mount(), [machine]);
  if (crash !== undefined) throw crash.err;
  return machine;
}

/** The height of one row of a session or device list. */
const ROW_HEIGHT = '3.5rem';

/** Two placeholder rows while a list loads. */
export function Loading({ show }: { show: boolean }): ReactNode {
  return show ? (
    <>
      <BlockSkeleton height={ROW_HEIGHT} />
      <BlockSkeleton height={ROW_HEIGHT} />
    </>
  ) : null;
}

/** The error region: `role="alert"`, so a screen reader reads a new error at once. It stays in the DOM while empty. */
export function Alert({ text, id }: { text: string | undefined; id?: string }): ReactNode {
  return (
    <p id={id} className="lw-auth__error" role="alert" aria-live="assertive">
      {text ?? ''}
    </p>
  );
}

/** The status region: `role="status"`, read when the reader is idle. */
export function Status({ text }: { text: string | undefined }): ReactNode {
  return (
    <p className="lw-auth__status" role="status" aria-live="polite">
      {text ?? ''}
    </p>
  );
}

/** A heading that takes the focus when its screen step starts. */
export function Heading({ children, ref }: { children: ReactNode; ref?: Ref<HTMLHeadingElement> }): ReactNode {
  return (
    <h1 className="lw-auth__title" tabIndex={-1} ref={ref}>
      {children}
    </h1>
  );
}

/** The buttons of a dialog: the action, then Cancel. */
export function DialogActions({ label, cancel, onCancel, onAction, submit, danger, loading, disabled }: DialogActionsFields): ReactNode {
  return (
    <div className="lw-auth__actions">
      <Button type={submit ? 'submit' : undefined} variant={danger ? 'danger' : undefined} loading={loading} disabled={disabled} onClick={onAction}>
        {label}
      </Button>
      <Button variant="ghost" onClick={onCancel}>
        {cancel}
      </Button>
    </div>
  );
}

/** Focuses the first enabled input under `el`. */
export function focusFirst(el: HTMLElement | null | undefined): void {
  el?.querySelector<HTMLInputElement>('input:not([disabled])')?.focus();
}

export interface CodeInputProps extends CodeInputFields {
  ref?: Ref<HTMLFieldSetElement>;
}

/**
 * Six one-digit inputs. A digit moves the focus on, Backspace on an empty input goes back, the
 * arrow keys move, and a paste or an autofill of the whole code fills every input.
 */
export function CodeInput({ digits, onDigits, onComplete, legend, t, invalid, disabled, describedBy, autofocus, ref }: CodeInputProps): ReactNode {
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const put = (index: number, text: string) => {
    const next = placeDigits(digits, index, text);
    onDigits(next.digits);
    inputs.current[next.focus]?.focus();
    if (next.digits.every((d) => d !== '')) onComplete?.(next.digits.join(''));
  };
  const clear = (index: number) => {
    const next = [...digits];
    next[index] = '';
    onDigits(next);
  };
  const onChange = (index: number, value: string) => {
    const d = digitsOf(value);
    if (d === '') clear(index);
    else put(index, d.length >= CODE_LENGTH ? d : d.slice(-1));
  };
  const onKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && event.currentTarget.value === '' && index > 0) {
      event.preventDefault();
      clear(index - 1);
      inputs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      inputs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowRight' && index < CODE_LENGTH - 1) {
      event.preventDefault();
      inputs.current[index + 1]?.focus();
    }
  };
  const onPaste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    put(index, event.clipboardData?.getData('text') ?? '');
  };
  return (
    <fieldset className="lw-auth__code" ref={ref} disabled={disabled} aria-describedby={describedBy}>
      <legend>{legend}</legend>
      {digits.map((digit, index) => (
        <input
          // The six inputs never move, so the position is a stable key.
          key={index}
          ref={(el) => {
            inputs.current[index] = el;
          }}
          className="lw-auth__digit"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          autoFocus={autofocus === true && index === 0}
          aria-label={t('auth.code.digit', { index: index + 1 })}
          aria-invalid={invalid ? 'true' : undefined}
          value={digit}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => onChange(index, e.currentTarget.value)}
          onKeyDown={(e) => onKeyDown(index, e)}
          onPaste={(e) => onPaste(index, e)}
        />
      ))}
    </fieldset>
  );
}

/** The QR code of an `otpauth://` URI as an SVG image with a text label. */
export function QrCode({ uri, label }: { uri: string; label: string }): ReactNode {
  const svg = useMemo(() => qrSvg(uri), [uri]);
  return (
    <svg className="lw-auth__qr" role="img" aria-label={label} viewBox={svg.viewBox} shapeRendering="crispEdges" data-lw-volatile="">
      <path d={svg.path} />
    </svg>
  );
}

/** The recovery codes, shown once: copy, download, and "I saved the codes" before Done. */
export function CodesPanel({ codes, t, onDone, fileName }: { codes: string[]; t: AuthTranslate; onDone: () => void; fileName?: string }): ReactNode {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <div className="lw-auth__form">
      <p className="lw-auth__intro">{t('auth.recovery.intro')}</p>
      <ul className="lw-auth__codes" aria-label={t('auth.recovery.list')}>
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="lw-auth__actions">
        <Button variant="secondary" onClick={() => void copyText(recoveryFile(codes)).then(setCopied)}>
          {t('auth.recovery.copy')}
        </Button>
        <Button variant="secondary" onClick={() => download(fileName ?? 'recovery-codes.txt', recoveryFile(codes))}>
          {t('auth.recovery.download')}
        </Button>
      </div>
      <Status text={copied ? t('auth.common.copied') : undefined} />
      <Checkbox label={t('auth.recovery.saved')} checked={saved} onChange={(e) => setSaved(e.currentTarget.checked)} />
      <Button disabled={!saved} onClick={onDone}>
        {t('auth.common.done')}
      </Button>
    </div>
  );
}
