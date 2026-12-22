// Forms with zod: one schema checks the form in the browser, and the field errors of a refused
// write (`api.input.invalid`) show under the same fields. A dirty form turns on the leave guard,
// and asks before the kit Dialog or Sheet that holds it closes.
import { Button, cx } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import type { ZodType } from 'zod';
import { ConsoleContext } from './context.tsx';
import { useUnsavedChanges, useUnsavedClose } from './leave-guard.tsx';

export interface ZodForm<T extends Record<string, unknown>> {
  values: T;
  /** Sets one field. */
  set<K extends keyof T>(field: K, value: T[K]): void;
  /** The first error per field path, from the schema or from the server. */
  errors: Record<string, string>;
  /** True when a value differs from the initial values. */
  dirty: boolean;
  /** Checks the values. Valid: calls `onValid` with the parsed values. Gives a submit handler. */
  submit(onValid: (parsed: T) => unknown): (event?: FormEvent) => void;
  /** New initial values, for example after a save. The form is clean again. */
  reset(values: T): void;
  /** Shows the field errors of a refused write. */
  serverErrors(fields: Record<string, string[]>): void;
}

function firstErrors(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const path = issue.path.length === 0 ? '_' : issue.path.map(String).join('.');
    out[path] ??= issue.message;
  }
  return out;
}

export function useZodForm<T extends Record<string, unknown>>(schema: ZodType<T>, initial: T): ZodForm<T> {
  const [base, setBase] = useState(initial);
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const dirty = useMemo(() => JSON.stringify(values) !== JSON.stringify(base), [values, base]);

  const set = useCallback(<K extends keyof T>(field: K, value: T[K]) => {
    setValues((was) => ({ ...was, [field]: value }));
    setErrors((was) => {
      if (!(String(field) in was)) return was;
      const next = { ...was };
      delete next[String(field)];
      return next;
    });
  }, []);

  const submit = useCallback(
    (onValid: (parsed: T) => unknown) => (event?: FormEvent) => {
      event?.preventDefault();
      const parsed = schema.safeParse(values);
      if (!parsed.success) {
        setErrors(firstErrors(parsed.error.issues));
        return;
      }
      setErrors({});
      void Promise.resolve(onValid(parsed.data));
    },
    [schema, values],
  );

  const reset = useCallback((next: T) => {
    setBase(next);
    setValues(next);
    setErrors({});
  }, []);

  const serverErrors = useCallback((fields: Record<string, string[]>) => {
    const out: Record<string, string> = {};
    for (const [path, list] of Object.entries(fields)) if (list[0] !== undefined) out[path] = list[0];
    setErrors(out);
  }, []);

  return { values, set, errors, dirty, submit, reset, serverErrors };
}

export interface FormProps<T extends Record<string, unknown>> {
  form: ZodForm<T>;
  onSubmit: (parsed: T) => unknown;
  /** Label of the submit button. */
  submitLabel?: string;
  busy?: boolean;
  /** Turns the leave guard on while the form is dirty. Default true. */
  guard?: boolean;
  /**
   * Asks before the kit `Dialog` or `Sheet` that holds the form closes (Escape, the close button,
   * the scrim, `useOverlayClose`) while the form is dirty. Default true.
   */
  closeGuard?: boolean;
  /** More class names of the `<form>`, after `lw-console-form`. */
  className?: string;
  /** More class names of the actions row, after `lw-console-actions`. */
  actionsClassName?: string;
  /** More content of the actions row, before the submit button: a Cancel button, an "Unsaved changes" text. */
  actions?: ReactNode;
  /** False: the submit button is off while the form is clean. Default true. */
  submitWhenClean?: boolean;
  children: ReactNode;
}

/** The error of the whole form, which belongs to no field. */
export function FormRootError({ errors }: { errors: Record<string, string> }): ReactNode {
  return errors._ ? (
    <p className="lw-console-form-error" role="alert">
      {errors._}
    </p>
  ) : null;
}

/** A `<form>` with the leave guard, the close guard, an actions row and a submit button. */
export function Form<T extends Record<string, unknown>>({
  form,
  onSubmit,
  submitLabel,
  busy,
  guard = true,
  closeGuard = true,
  className,
  actionsClassName,
  actions,
  submitWhenClean = true,
  children,
}: FormProps<T>): ReactNode {
  const t = useContext(ConsoleContext)?.t ?? ((key: string) => key);
  useUnsavedChanges(guard && form.dirty);
  useUnsavedClose(closeGuard && form.dirty);
  return (
    <form className={cx('lw-console-form', className)} onSubmit={form.submit(onSubmit)} noValidate>
      {children}
      <FormRootError errors={form.errors} />
      <div className={cx('lw-console-actions', actionsClassName)}>
        {actions}
        <Button type="submit" disabled={!submitWhenClean && !form.dirty} loading={busy ?? false}>
          {submitLabel ?? t('console.form.save')}
        </Button>
      </div>
    </form>
  );
}
