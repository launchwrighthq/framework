// The typed field set of a zod form: each field of `fields` reads its value and its error from the
// form, and a change sets the changed keys only, so the form keeps its dirty state per field.
import type { ReactNode } from 'react';
import type { ZodForm } from '../../react/services/form.tsx';
import { type TypedField, TypedFields } from '../../react/services/json-editor.tsx';

export function ZodFields<T extends Record<string, unknown>>({ form, fields }: { form: ZodForm<T>; fields: readonly TypedField[] }): ReactNode {
  return (
    <TypedFields
      fields={fields}
      value={form.values}
      errors={form.errors}
      onChange={(next) => {
        for (const field of fields) if (!Object.is(next[field.key], form.values[field.key])) form.set(field.key as keyof T, next[field.key] as T[keyof T]);
      }}
    />
  );
}
