import type { Control } from '@launchwrighthq/ui/stories';
import { Checkbox, Input, Select, Textarea, Toggle } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useState } from 'react';

export interface KitControlsProps {
  controls: Record<string, Control>;
  props: Record<string, unknown>;
  onChange(key: string, value: unknown): void;
}

/** A JSON field: the text stays as typed until it parses, and an error names the fault. */
function JsonField({ name, value, onChange }: { name: string; value: unknown; onChange(value: unknown): void }): ReactNode {
  const shown = JSON.stringify(value, null, 2) ?? '';
  const [draft, setDraft] = useState(shown);
  const [error, setError] = useState<string | undefined>(undefined);
  useEffect(() => {
    setDraft(shown);
    setError(undefined);
  }, [shown]);
  return (
    <Textarea
      label={name}
      rows={Math.min(10, Math.max(3, draft.split('\n').length))}
      value={draft}
      error={error}
      className="lab-kit-json"
      onChange={(e) => {
        setDraft(e.target.value);
        try {
          onChange(JSON.parse(e.target.value));
          setError(undefined);
        } catch (err) {
          if (!(err instanceof SyntaxError)) throw err;
          setError(err.message);
        }
      }}
    />
  );
}

function ControlInput({ name, control, value, onChange }: { name: string; control: Control; value: unknown; onChange(value: unknown): void }): ReactNode {
  switch (control.kind) {
    case 'text':
      return control.multiline ? (
        <Textarea label={name} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <Input label={name} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
      );
    case 'number':
      return (
        <Input
          label={name}
          type="number"
          value={typeof value === 'number' ? String(value) : ''}
          {...(control.min !== undefined ? { min: control.min } : {})}
          {...(control.max !== undefined ? { max: control.max } : {})}
          {...(control.step !== undefined ? { step: control.step } : {})}
          onChange={(e) => onChange(e.target.value === '' ? control.default : Number(e.target.value))}
        />
      );
    case 'boolean':
      return <Toggle label={name} checked={value === true} onChange={onChange} />;
    case 'select':
      return <Select label={name} options={control.options.map((o) => ({ value: o, label: o }))} value={String(value ?? control.default)} onChange={(e) => onChange(e.target.value)} />;
    case 'multi': {
      const on = Array.isArray(value) ? (value as string[]) : [];
      return (
        <fieldset className="lab-kit-multi">
          <legend>{name}</legend>
          {control.options.map((o) => (
            <Checkbox key={o} label={o} checked={on.includes(o)} onChange={(e) => onChange(e.target.checked ? control.options.filter((x) => x === o || on.includes(x)) : on.filter((x) => x !== o))} />
          ))}
        </fieldset>
      );
    }
    case 'color':
      return <Input label={name} type="color" value={String(value ?? control.default)} onChange={(e) => onChange(e.target.value)} />;
    case 'date':
      return <Input label={name} value={String(value ?? '')} hint="An ISO date or time" onChange={(e) => onChange(e.target.value)} />;
    case 'json':
      return <JsonField name={name} value={value} onChange={onChange} />;
    case 'action':
      return null;
  }
}

/** One field per control, in the order of the story. An action control has no field; its calls show in the log. */
export function KitControls({ controls, props, onChange }: KitControlsProps): ReactNode {
  const fields = Object.entries(controls).filter(([, c]) => c.kind !== 'action');
  if (fields.length === 0) return <p className="lab-muted">This story has no props to change.</p>;
  return (
    <div className="lab-kit-controls">
      {fields.map(([key, control]) => (
        <ControlInput key={key} name={key} control={control} value={props[key]} onChange={(v) => onChange(key, v)} />
      ))}
    </div>
  );
}
