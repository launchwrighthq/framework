// The editors of a structured value in a console form, in place of a raw JSON box: a typed field
// set for a value of a known shape, and a JSON editor that checks the text, with an optional zod
// schema, for a free value.
import { Button, Toggle, useKitClass } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { ZodType } from 'zod';
import { errorText } from './client.mts';
import { useConsole } from './context.tsx';
import { DateField } from './date-field.tsx';
import { type ChipOption, ChipPicker, FormField } from './form-layout.tsx';
import './css/form.css';

export type JsonCheck = { ok: true; value: unknown } | { ok: false; message: string };

/** Parses `text` and checks it against `schema`. The message names the first problem. */
export function checkJson(text: string, schema?: ZodType): JsonCheck {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (err) {
    return { ok: false, message: errorText(err) };
  }
  if (schema === undefined) return { ok: true, value };
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  const path = issue === undefined || issue.path.length === 0 ? '' : `${issue.path.map(String).join('.')}: `;
  return { ok: false, message: `${path}${issue?.message ?? 'invalid'}` };
}

export interface JsonEditorProps {
  label: string;
  /** The JSON text. */
  value: string;
  onChange: (text: string) => void;
  /** Checks the parsed value. Absent: any JSON passes. */
  schema?: ZodType;
  info?: string;
  hint?: string;
  /** The lines of the box. Default 8. */
  rows?: number;
}

/** A monospace JSON box that shows the parse or schema error under it, with a button that formats the text. */
export function JsonEditor({ label, value, onChange, schema, info, hint, rows = 8 }: JsonEditorProps): ReactNode {
  const { t } = useConsole();
  const k = useKitClass('textarea');
  const check = value.trim() === '' ? null : checkJson(value, schema);
  const error = check !== null && !check.ok ? t('console.form.jsonInvalid', { message: check.message }) : undefined;
  return (
    <FormField label={label} error={error} wide {...(info === undefined ? {} : { info })} {...(hint === undefined ? {} : { hint })}>
      {(control) => (
        <div className="lw-console-json-editor">
          <textarea {...control} className={k('field')} rows={rows} spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />
          <Button variant="ghost" size="sm" disabled={check === null || !check.ok} onClick={() => check?.ok && onChange(JSON.stringify(check.value, null, 2))}>
            {t('console.form.jsonFormat')}
          </Button>
        </div>
      )}
    </FormField>
  );
}

interface FieldBase {
  key: string;
  label: string;
  info?: string;
  hint?: string;
}

/** One field of a typed field set. */
export type TypedField =
  | (FieldBase & { kind: 'text'; max?: number })
  | (FieldBase & { kind: 'number'; min?: number; max?: number; step?: number })
  | (FieldBase & { kind: 'boolean' })
  | (FieldBase & { kind: 'choice'; options: readonly ChipOption[] })
  | (FieldBase & { kind: 'date'; mode?: 'date' | 'datetime' });

export interface TypedFieldsProps {
  fields: readonly TypedField[];
  value: Readonly<Record<string, unknown>>;
  onChange: (value: Record<string, unknown>) => void;
  /** The error of each field key. */
  errors?: Readonly<Record<string, string>>;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value));

/** The control of a field that carries its own label: a switch, chips or a date. */
function LabelledControl({ field, value, set }: { field: TypedField & { kind: 'boolean' | 'choice' | 'date' }; value: unknown; set: (next: unknown) => void }): ReactNode {
  if (field.kind === 'boolean') return <Toggle label={field.label} checked={value === true} onChange={set} />;
  if (field.kind === 'date') return <DateField label={field.label} value={text(value)} onChange={set} mode={field.mode ?? 'date'} />;
  return (
    <div className="lw-console-field">
      <span className="lw-console-field-head">{field.label}</span>
      <ChipPicker label={field.label} options={field.options} value={text(value)} onChange={set} />
    </div>
  );
}

/** One labelled input per field of a known shape: text, number, switch, chips or date. */
export function TypedFields({ fields, value, onChange, errors }: TypedFieldsProps): ReactNode {
  const k = useKitClass('input');
  const set = (key: string, next: unknown): void => onChange({ ...value, [key]: next });
  return (
    <>
      {fields.map((field) => {
        const error = errors?.[field.key];
        if (field.kind === 'boolean' || field.kind === 'date' || field.kind === 'choice') {
          return (
            <div key={field.key} className="lw-console-typed-field" data-kind={field.kind}>
              <LabelledControl field={field} value={value[field.key]} set={(next) => set(field.key, next)} />
              {error === undefined ? null : (
                <p className="lw-console-field-error" role="alert">
                  {error}
                </p>
              )}
            </div>
          );
        }
        const current = text(value[field.key]);
        const count = field.kind === 'text' && field.max !== undefined ? { length: current.length, max: field.max } : undefined;
        return (
          <FormField key={field.key} label={field.label} error={error} {...(field.info === undefined ? {} : { info: field.info })} {...(field.hint === undefined ? {} : { hint: field.hint })} {...(count === undefined ? {} : { count })}>
            {(control) =>
              field.kind === 'number' ? (
                <input
                  {...control}
                  className={k('field')}
                  type="number"
                  inputMode="decimal"
                  value={current}
                  {...(field.min === undefined ? {} : { min: field.min })}
                  {...(field.max === undefined ? {} : { max: field.max })}
                  {...(field.step === undefined ? {} : { step: field.step })}
                  onChange={(e) => set(field.key, e.target.value === '' ? null : Number(e.target.value))}
                />
              ) : (
                <input {...control} className={k('field')} type="text" value={current} onChange={(e) => set(field.key, e.target.value)} />
              )
            }
          </FormField>
        );
      })}
    </>
  );
}
