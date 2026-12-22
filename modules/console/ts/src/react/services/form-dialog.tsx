// The overlay forms of a console page. A create flow opens in a sheet on the right edge, and a
// short edit in a dialog. Cancel, Escape, the close button and the scrim close it, and ask first
// while the form is dirty. The route leave guard stays off, because the overlay holds the whole form.
import { Alert, Button, Dialog, Sheet, SheetFooter, type SheetSize, startControl, useOverlayClose } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useConsole } from './context.tsx';
import { Form, FormRootError, type ZodForm } from './form.tsx';
import { useUnsavedClose } from './leave-guard.tsx';

export interface SheetFormProps<T extends Record<string, unknown>> {
  form: ZodForm<T>;
  onSubmit: (parsed: T) => unknown;
  /** The label of the submit button. Default "Save". */
  submitLabel?: string;
  busy?: boolean;
  /** The refusal of the last submit, above the fields. `errorText` of `useWrite` gives it. */
  error?: ReactNode | null;
  /** Asks before the overlay closes while the form is dirty. Default true. */
  closeGuard?: boolean;
  children: ReactNode;
}

export interface FormDialogProps<T extends Record<string, unknown>> extends SheetFormProps<T> {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
}

export interface FormSheetProps<T extends Record<string, unknown>> extends FormDialogProps<T> {
  /** The width. Default `xl`, 576 px. */
  size?: SheetSize;
}

/** The refusal above the fields. It scrolls into view, because the submit button of a long form is far below it. */
function FormRefusal({ error }: { error: ReactNode }): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const shown = Boolean(error);
  useEffect(() => {
    // jsdom has no `scrollIntoView`.
    if (shown) root.current?.scrollIntoView?.({ block: 'nearest' });
  }, [shown]);
  return shown ? (
    <div ref={root} data-wide="true">
      <Alert tone="error">{error}</Alert>
    </div>
  ) : null;
}

/**
 * The refusal that belongs to this opening of the form, and a submit that keeps it so. A refusal
 * from before the form opened stays hidden, and a submit that fails the schema hides the old one.
 */
function useRefusal<T extends Record<string, unknown>>(form: ZodForm<T>, error: ReactNode): { refusal: ReactNode; form: ZodForm<T> } {
  const [old, setOld] = useState(error);
  if (old && old !== error) setOld(null);
  const submit: ZodForm<T>['submit'] = (onValid) => (event?: FormEvent) => {
    let valid = false;
    form.submit((parsed) => {
      valid = true;
      return onValid(parsed);
    })(event);
    if (!valid) setOld(error);
  };
  return { refusal: old ? null : error, form: { ...form, submit } };
}

/** The Cancel button of an overlay form. It asks the close guards first. */
function CancelButton(): ReactNode {
  const { t } = useConsole();
  return (
    <Button variant="secondary" onClick={useOverlayClose()}>
      {t('console.form.cancel')}
    </Button>
  );
}

/** The form of one step in a `Sheet`: the fields, then Cancel and the submit button at the bottom edge. */
export function SheetForm<T extends Record<string, unknown>>({ form, onSubmit, submitLabel, busy, error, closeGuard, children }: SheetFormProps<T>): ReactNode {
  const { t } = useConsole();
  const own = useRefusal(form, error);
  useUnsavedClose((closeGuard ?? true) && form.dirty);
  return (
    <form onSubmit={own.form.submit(onSubmit)} noValidate>
      <div className="lw-console-form" data-autofocus="true">
        <FormRefusal error={own.refusal} />
        {children}
        <FormRootError errors={form.errors} />
      </div>
      <SheetFooter>
        <CancelButton />
        <Button type="submit" loading={busy ?? false}>
          {submitLabel ?? t('console.form.save')}
        </Button>
      </SheetFooter>
    </form>
  );
}

export interface SheetStepProps {
  /** The step on screen. A new value moves the focus. */
  step: string | number;
  children: ReactNode;
}

/**
 * The body of a flow with several steps in one open `Sheet`. When `step` changes, the focus moves
 * to the first control of the new step, or to the sheet when the step has none.
 */
export function SheetStep({ step, children }: SheetStepProps): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    const own = root.current;
    if (own !== null) (startControl(own) ?? own.closest<HTMLElement>('[aria-modal="true"]'))?.focus();
  }, [step]);
  return (
    <div ref={root} className="lw-console-sheet-step">
      {children}
    </div>
  );
}

/** The form of a `FormDialog`. It mounts on each open, so `useRefusal` starts fresh. */
function DialogForm<T extends Record<string, unknown>>({ form, onSubmit, submitLabel, busy, error, closeGuard, children }: SheetFormProps<T>): ReactNode {
  const own = useRefusal(form, error);
  return (
    <Form
      form={own.form}
      onSubmit={onSubmit}
      guard={false}
      closeGuard={closeGuard ?? true}
      busy={busy ?? false}
      className="lw-console-overlay-form"
      actionsClassName="lw-console-overlay-actions"
      {...(submitLabel === undefined ? {} : { submitLabel })}
      actions={<CancelButton />}
    >
      <FormRefusal error={own.refusal} />
      {children}
    </Form>
  );
}

/** A short edit in a modal dialog. A create flow opens in a `FormSheet`. */
export function FormDialog<T extends Record<string, unknown>>({ open, onClose, title, description, ...form }: FormDialogProps<T>): ReactNode {
  const { t } = useConsole();
  return (
    <Dialog open={open} onClose={onClose} title={title} description={description} closeLabel={t('console.form.close')} className="lw-console-form-dialog">
      <DialogForm {...form} />
    </Dialog>
  );
}

/** A create form in a sheet on the right edge, with one field or with many. */
export function FormSheet<T extends Record<string, unknown>>({ open, onClose, title, description, size, ...form }: FormSheetProps<T>): ReactNode {
  const { t } = useConsole();
  return (
    <Sheet open={open} onClose={onClose} title={title} description={description} closeLabel={t('console.form.close')} size={size ?? 'xl'}>
      <SheetForm {...form} />
    </Sheet>
  );
}
