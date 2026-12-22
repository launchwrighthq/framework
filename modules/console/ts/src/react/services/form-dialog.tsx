// The create flows of a console page: a zod form in a dialog for up to 4 fields, or in a sheet on
// the right edge for a longer form. Cancel, Escape, the close button and the scrim close it, and
// ask first while the form is dirty. The route leave guard stays off, because the overlay holds
// the whole form.
import { Button, Dialog, Sheet, useOverlayClose } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { useConsole } from './context.tsx';
import { Form, type ZodForm } from './form.tsx';

export interface FormDialogProps<T extends Record<string, unknown>> {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  form: ZodForm<T>;
  onSubmit: (parsed: T) => unknown;
  /** The label of the submit button. Default "Save". */
  submitLabel?: string;
  busy?: boolean;
  /** Asks before the overlay closes while the form is dirty. Default true. */
  closeGuard?: boolean;
  children: ReactNode;
}

function OverlayForm<T extends Record<string, unknown>>({ form, onSubmit, submitLabel, busy, closeGuard, onClose, children }: FormDialogProps<T>): ReactNode {
  const { t } = useConsole();
  const close = useOverlayClose() ?? onClose;
  return (
    <Form
      form={form}
      onSubmit={onSubmit}
      guard={false}
      closeGuard={closeGuard ?? true}
      busy={busy ?? false}
      className="lw-console-overlay-form"
      actionsClassName="lw-console-overlay-actions"
      {...(submitLabel === undefined ? {} : { submitLabel })}
      actions={
        <Button variant="secondary" onClick={close}>
          {t('console.form.cancel')}
        </Button>
      }
    >
      {children}
    </Form>
  );
}

/** A create form of up to 4 fields in a modal dialog. */
export function FormDialog<T extends Record<string, unknown>>(props: FormDialogProps<T>): ReactNode {
  const { t } = useConsole();
  return (
    <Dialog open={props.open} onClose={props.onClose} title={props.title} description={props.description} closeLabel={t('console.form.close')} className="lw-console-form-dialog">
      <OverlayForm {...props} />
    </Dialog>
  );
}

/** A create form of more than 4 fields in a sheet on the right edge of the screen. */
export function FormSheet<T extends Record<string, unknown>>(props: FormDialogProps<T>): ReactNode {
  const { t } = useConsole();
  return (
    <Sheet open={props.open} onClose={props.onClose} title={props.title} description={props.description} closeLabel={t('console.form.close')} className="lw-console-form-sheet">
      <OverlayForm {...props} />
    </Sheet>
  );
}
