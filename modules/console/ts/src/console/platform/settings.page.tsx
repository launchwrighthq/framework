import { Badge, Button, Input, Select, Toggle } from '@launchwrighthq/ui/react';
import { type ReactNode, useMemo, useState } from 'react';
import { z, type ZodType } from 'zod';
import type { SettingView } from '../../services/wire.mts';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { Form, useZodForm, type ZodForm } from '../../react/services/form.tsx';
import { ChipPicker, FormField, FormSection } from '../../react/services/form-layout.tsx';
import { JsonEditor, type TypedField, TypedFields } from '../../react/services/json-editor.tsx';
import { consolePage } from '../../react/services/page.mts';
import { errorText } from '../../react/services/client.mts';
import '../../react/services/css/setting.css';

export const meta = consolePage({
  path: '/settings',
  permission: 'console.settings.read',
  scope: 'platform',
  nav: { group: 'setup', parent: 'settings', label: 'console.nav.general', icon: 'settings', order: 10 },
});

interface Draft extends Record<string, unknown> {
  /** The value as the field holds it: a boolean, or text (numbers and JSON are parsed on save). */
  value: unknown;
  reason: string;
  /** `global`, `tenant`, `environment`, or the custom scope of the scope pick. */
  scope: string;
}

/**
 * A setting as `GET /settings` gives it: `SettingView` with a custom scope as a possible source,
 * the scopes of the key besides global and machine, the family pattern of a family key, and the
 * environment of the read for a key that takes scope `environment`.
 */
export type SettingField = Omit<SettingView, 'source'> & { source: string; scopes?: string[]; family?: string; environment?: string };

/** The scope id that the page reads and writes, for example `{ scope: 'team', id: 'a1' }` or another environment. */
export interface ScopePick {
  scope: string;
  id: string;
}

/** The scopes of the fields that take an id (every scope besides tenant), in the order they first appear. */
export function pickableScopes(fields: readonly SettingField[]): string[] {
  return [...new Set(fields.flatMap((f) => (f.scopes ?? []).filter((s) => s !== 'tenant')))];
}

/** The name of the global row: it applies to each tenant and environment without a row of its own. */
function globalLabel(scopes: readonly string[]): string {
  if (!scopes.includes('environment')) return 'Every tenant';
  return scopes.includes('tenant') ? 'Every tenant and environment' : 'Every environment';
}

/** The rows that a change of `field` can go to: the global row, this tenant, the environment of the read, and the picked custom scope id. */
export function scopeOptions(field: SettingField, pick: ScopePick | null): Array<{ value: string; label: string }> {
  const scopes = field.scopes ?? (field.scope === 'tenant' ? ['tenant'] : []);
  return [
    { value: 'global', label: globalLabel(scopes) },
    ...(scopes.includes('tenant') ? [{ value: 'tenant', label: 'This tenant' }] : []),
    ...(scopes.includes('environment') && field.environment !== undefined ? [{ value: 'environment', label: `This environment (${field.environment})` }] : []),
    ...(pick && pick.scope !== 'environment' && scopes.includes(pick.scope) ? [{ value: pick.scope, label: `This ${pick.scope} (${pick.id})` }] : []),
  ];
}

const FAMILY_PART = /^[a-z0-9][a-z0-9_-]*$/;

/** The `{name}` parts of a family pattern, in key order. */
export function familyParts(pattern: string): string[] {
  return [...pattern.matchAll(/\{([a-z][a-z0-9_]*)\}/g)].map((m) => m[1] as string);
}

/** The member key of a family from the part values. Undefined while a part is empty or not lower case. */
export function memberKey(pattern: string, parts: Readonly<Record<string, string>>): string | undefined {
  let ok = true;
  const key = pattern.replace(/\{([a-z][a-z0-9_]*)\}/g, (_all, name: string) => {
    const value = (parts[name] ?? '').trim();
    if (!FAMILY_PART.test(value)) ok = false;
    return value;
  });
  return ok ? key : undefined;
}

/** How a flag is rolled out: to every actor, a share of the users or tenants, or listed ids. */
export type FlagMode = 'all' | 'user' | 'tenant' | 'allow';

/** A flag value as the form holds it. The percent and the ids are text until the save. */
export interface FlagDraft extends Record<string, unknown> {
  enabled: boolean;
  mode: FlagMode;
  percent: string;
  /** The ids, separated by commas or spaces. */
  allow: string;
}

interface FlagValueView {
  enabled?: unknown;
  rollout?: { by?: unknown; percent?: unknown; allow?: unknown };
}

/** The form draft of a flag value `{ enabled, rollout? }`. */
export function flagDraft(value: unknown): FlagDraft {
  const v = (typeof value === 'object' && value !== null ? value : {}) as FlagValueView;
  const enabled = v.enabled === true;
  const r = v.rollout;
  if (r && Array.isArray(r.allow)) return { enabled, mode: 'allow', percent: '', allow: r.allow.map(String).join(', ') };
  if (r && (r.by === 'user' || r.by === 'tenant')) return { enabled, mode: r.by, percent: String(r.percent ?? ''), allow: '' };
  return { enabled, mode: 'all', percent: '', allow: '' };
}

/** One line for a flag value, for example "On for 25 % of the users". */
export function flagSummary(value: unknown): string {
  const d = flagDraft(value);
  if (!d.enabled) return 'Off for every user';
  if (d.mode === 'all') return 'On for every user';
  if (d.mode === 'allow') return `On for the listed ids only: ${d.allow}`;
  return `On for ${d.percent} % of the ${d.mode === 'user' ? 'users' : 'tenants'}`;
}

/** Checks a flag draft and turns it into the flag value that the server stores. */
const flagDraftSchema = z
  .object({ enabled: z.boolean(), mode: z.enum(['all', 'user', 'tenant', 'allow']), percent: z.string(), allow: z.string() })
  .transform((d, ctx) => {
    if (d.mode === 'all') return { enabled: d.enabled };
    if (d.mode === 'allow') {
      const ids = d.allow.split(/[\s,]+/).filter((id) => id !== '');
      if (ids.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['allow'], message: 'Give one id or more' });
        return z.NEVER;
      }
      return { enabled: d.enabled, rollout: { allow: ids } };
    }
    const percent = Number(d.percent);
    if (d.percent.trim() === '' || !Number.isFinite(percent) || percent < 0 || percent > 100) {
      ctx.addIssue({ code: 'custom', path: ['percent'], message: 'Give a percent from 0 to 100' });
      return z.NEVER;
    }
    return { enabled: d.enabled, rollout: { by: d.mode, percent } };
  });

/** The JSON schema of one property that a typed field reads. */
interface PropertySchema {
  type?: unknown;
  title?: unknown;
  description?: unknown;
  enum?: unknown;
  minimum?: unknown;
  maximum?: unknown;
  maxLength?: unknown;
}

/** The most choices of an enum property that show as chips. */
const CHIP_CHOICES = 6;

function typedProperty(key: string, schema: PropertySchema): TypedField | null {
  const base = { key, label: typeof schema.title === 'string' ? schema.title : key, ...(typeof schema.description === 'string' ? { info: schema.description } : {}) };
  if (Array.isArray(schema.enum) && schema.enum.length <= CHIP_CHOICES && schema.enum.every((v) => typeof v === 'string')) {
    return { ...base, kind: 'choice', options: (schema.enum as string[]).map((v) => ({ value: v, label: v })) };
  }
  if (schema.type === 'string') return { ...base, kind: 'text', ...(typeof schema.maxLength === 'number' ? { max: schema.maxLength } : {}) };
  if (schema.type === 'boolean') return { ...base, kind: 'boolean' };
  if (schema.type === 'number' || schema.type === 'integer') {
    return {
      ...base,
      kind: 'number',
      ...(typeof schema.minimum === 'number' ? { min: schema.minimum } : {}),
      ...(typeof schema.maximum === 'number' ? { max: schema.maximum } : {}),
      ...(schema.type === 'integer' ? { step: 1 } : {}),
    };
  }
  return null;
}

/**
 * The typed fields of an object setting whose schema lists flat properties of a known type: text,
 * number, switch or a few choices. Null for any other value, which the JSON editor takes.
 */
export function typedShape(field: Pick<SettingView, 'type' | 'schema'>): TypedField[] | null {
  if (field.type !== 'object') return null;
  const properties = field.schema.properties;
  if (typeof properties !== 'object' || properties === null) return null;
  const fields = Object.entries(properties as Record<string, PropertySchema>).map(([key, schema]) => typedProperty(key, schema));
  return fields.length > 0 && fields.every((f) => f !== null) ? (fields as TypedField[]) : null;
}

/** The text of a value in a text field: JSON for arrays, objects and `json`, else the plain text. A flag gives its draft, a typed object its copy. */
export function fieldText(field: Pick<SettingView, 'type' | 'schema'>, value: unknown): unknown {
  if (field.type === 'flag') return flagDraft(value);
  if (typedShape(field) !== null) return typeof value === 'object' && value !== null ? { ...value } : {};
  if (field.type === 'boolean') return value === true;
  if (value === null || value === undefined) return '';
  if (field.type === 'array' || field.type === 'object' || field.type === 'json') return JSON.stringify(value, null, 2);
  return String(value);
}

/** A JSON text that turns into its value. An empty text is null for a `nullable` field. */
const jsonText = (nullable: boolean): ZodType =>
  z.string().transform((text, ctx) => {
    if (nullable && text.trim() === '') return null;
    try {
      return JSON.parse(text) as unknown;
    } catch (err) {
      ctx.addIssue({ code: 'custom', message: `This is not JSON: ${errorText(err)}` });
      return z.NEVER;
    }
  });

/** The zod schema of the form of one key. It turns the field text into the JSON value. */
export function draftSchema(field: SettingField): ZodType<Draft> {
  let value: ZodType;
  let takesEmpty = field.type === 'boolean' || field.type === 'flag';
  switch (field.type) {
    case 'boolean':
      value = z.boolean();
      break;
    case 'integer':
      value = z.coerce.number().int('Give a whole number');
      break;
    case 'number':
      value = z.coerce.number('Give a number');
      break;
    case 'enum':
      value = z.string().refine((v) => (field.options ?? []).map(String).includes(v), 'Choose one of the options');
      break;
    case 'string':
      value = z.string();
      break;
    case 'flag':
      value = flagDraftSchema;
      break;
    case 'object':
      if (typedShape(field) !== null) {
        value = z.record(z.string(), z.unknown());
        break;
      }
      value = jsonText(field.nullable);
      takesEmpty = true;
      break;
    default:
      value = jsonText(field.nullable);
      takesEmpty = true;
  }
  if (field.nullable && !takesEmpty) value = z.union([z.literal('').transform(() => null), value]);
  return z.object({ value, reason: z.string().trim().min(1, 'Give the reason for the change'), scope: z.string().min(1) }) as unknown as ZodType<Draft>;
}

type DraftForm = ZodForm<Draft>;

const ROLLOUTS = [
  { value: 'all', label: 'Every user' },
  { value: 'user', label: 'A share of the users' },
  { value: 'tenant', label: 'A share of the tenants' },
  { value: 'allow', label: 'Listed ids' },
];

/** The input of the value: a flag editor, a toggle, a select, a JSON text area or a text field. */
function ValueInput({ field, form, writable }: { field: SettingField; form: DraftForm; writable: boolean }): ReactNode {
  const v = form.values.value;
  if (field.type === 'flag') {
    const d = v as FlagDraft;
    const setFlag = (patch: Partial<FlagDraft>): void => form.set('value', { ...d, ...patch });
    return (
      <>
        <Toggle label="On" checked={d.enabled} disabled={!writable} onChange={(on) => setFlag({ enabled: on })} />
        {writable ? (
          <FormField label="Rollout" info="A share keeps each user or tenant in the same group on every request.">
            {() => <ChipPicker label="Rollout" options={ROLLOUTS} value={d.mode} onChange={(mode) => setFlag({ mode: mode as FlagMode })} />}
          </FormField>
        ) : null}
        {d.mode === 'user' || d.mode === 'tenant' ? (
          <Input
            label="Percent"
            type="number"
            value={d.percent}
            disabled={!writable}
            error={form.errors['value.percent']}
            onChange={(e) => setFlag({ percent: e.target.value })}
          />
        ) : null}
        {d.mode === 'allow' ? (
          <Input label="Ids" value={d.allow} disabled={!writable} error={form.errors['value.allow']} onChange={(e) => setFlag({ allow: e.target.value })} />
        ) : null}
      </>
    );
  }
  if (field.type === 'boolean') return <Toggle label="Value" checked={v === true} disabled={!writable} onChange={(on) => form.set('value', on)} />;
  if (field.type === 'enum' && writable && (field.options ?? []).length <= CHIP_CHOICES) {
    return (
      <FormField label="Value">
        {() => <ChipPicker label="Value" options={(field.options ?? []).map((o) => ({ value: String(o), label: String(o) }))} value={String(v)} onChange={(next) => form.set('value', next)} />}
      </FormField>
    );
  }
  if (field.type === 'enum') {
    return (
      <Select
        label="Value"
        value={String(v)}
        disabled={!writable}
        options={(field.options ?? []).map((o) => ({ value: String(o), label: String(o) }))}
        onChange={(e) => form.set('value', e.target.value)}
      />
    );
  }
  const shape = typedShape(field);
  if (shape !== null) {
    if (!writable) return <pre className="lw-console-json">{JSON.stringify(v, null, 2)}</pre>;
    const errors = Object.fromEntries(Object.entries(form.errors).flatMap(([path, message]) => (path.startsWith('value.') ? [[path.slice('value.'.length), message]] : [])));
    return <TypedFields fields={shape} value={v as Record<string, unknown>} errors={errors} onChange={(next) => form.set('value', next)} />;
  }
  if (field.type === 'array' || field.type === 'object' || field.type === 'json') {
    if (!writable) return <pre className="lw-console-json">{String(v)}</pre>;
    return (
      <>
        <JsonEditor label="Value (JSON)" value={String(v)} onChange={(text) => form.set('value', text)} rows={6} />
        {form.errors.value ? (
          <p className="lw-console-form-error" role="alert">
            {form.errors.value}
          </p>
        ) : null}
      </>
    );
  }
  return (
    <Input
      label="Value"
      type={field.type === 'string' ? 'text' : 'number'}
      value={String(v)}
      disabled={!writable}
      error={form.errors.value}
      onChange={(e) => form.set('value', e.target.value)}
    />
  );
}

/** The badges of a field: its source, flag, scopes, family, restart and an invalid stored value. */
function FieldBadges({ field }: { field: SettingField }): ReactNode {
  const scopes = field.scopes ?? (field.scope === 'tenant' ? ['tenant'] : []);
  return (
    <p className="lw-console-setting-badges">
      <Badge>{field.source}</Badge> {field.type === 'flag' ? <Badge tone="secondary">flag</Badge> : null}{' '}
      {scopes.map((s) => (
        <Badge key={s} tone="secondary">{`${s} key`}</Badge>
      ))}{' '}
      {field.family !== undefined ? <Badge tone="secondary">{field.family === field.key ? 'family' : `member of ${field.family}`}</Badge> : null}{' '}
      {field.bootOnly ? <Badge tone="warning">restart</Badge> : null} {field.invalid ? <Badge tone="error">stored value invalid</Badge> : null}
    </p>
  );
}

/** One input per `{name}` part of a family pattern. The saved key is the member key that the parts give. */
function MemberParts({ pattern, parts, error, onChange }: { pattern: string; parts: Record<string, string>; error: string | undefined; onChange: (parts: Record<string, string>) => void }): ReactNode {
  return (
    <>
      {familyParts(pattern).map((name, i, all) => (
        <Input
          key={name}
          label={`Key part ${name}`}
          value={parts[name] ?? ''}
          error={i === all.length - 1 ? error : undefined}
          onChange={(e) => onChange({ ...parts, [name]: e.target.value })}
        />
      ))}
    </>
  );
}

function SettingForm({ field, pick, onSaved }: { field: SettingField; pick: ScopePick | null; onSaved: () => void }): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const schema = useMemo(() => draftSchema(field), [field]);
  const form = useZodForm<Draft>(schema, { value: fieldText(field, field.effective), reason: '', scope: 'global' });
  const [parts, setParts] = useState<Record<string, string>>({});
  const [partError, setPartError] = useState<string | undefined>(undefined);
  const isFamily = field.family === field.key;
  const pathOf = (key: string): string => `/settings/${encodeURIComponent(key)}`;
  const where = (scope: string): Record<string, string> => (pick && scope === pick.scope ? { scope, id: pick.id } : { scope });
  const save = useWrite((key: string, d: Draft) => client.put(pathOf(key), { ...d, ...where(d.scope) }), {
    onDone: () => {
      form.reset({ ...form.values, reason: '' });
      onSaved();
    },
  });
  const reset = useWrite((reason: string, scope: string) => client.post(`${pathOf(field.key)}/reset`, { reason, ...where(scope) }), { onDone: onSaved });
  const writable = can('console.settings.write') && !field.secret;
  const options = scopeOptions(field, pick);
  const submit = (d: Draft): void => {
    const key = isFamily ? memberKey(field.key, parts) : field.key;
    setPartError(key === undefined ? 'Give each key part in lower case letters, digits, "_" or "-"' : undefined);
    if (key !== undefined) void save.run(key, d);
  };
  const titleId = `lw-setting-${field.key}`;
  return (
    <section className="lw-console-setting" aria-labelledby={titleId}>
      <div className="lw-console-setting-info">
        <h3 id={titleId} className="lw-console-setting-key">
          {field.key}
        </h3>
        <p className="lw-console-setting-text">{field.description}</p>
        <FieldBadges field={field} />
        {field.type === 'flag' ? <p className="lw-console-setting-text">{flagSummary(field.effective)}</p> : null}
      </div>
      {field.secret ? (
        <p className="lw-console-setting-edit">[secret]</p>
      ) : (
        <div className="lw-console-setting-edit">
        <Form form={form} busy={save.busy} guard={writable} onSubmit={submit}>
          {isFamily && writable ? <MemberParts pattern={field.key} parts={parts} error={partError} onChange={setParts} /> : null}
          <ValueInput field={field} form={form} writable={writable} />
          {writable ? <Input label="Reason" value={form.values.reason} error={form.errors.reason} onChange={(e) => form.set('reason', e.target.value)} /> : null}
          {writable && options.length > 1 ? (
            <FormField label="Applies to">{() => <ChipPicker label="Applies to" options={options} value={form.values.scope} onChange={(scope) => form.set('scope', scope)} />}</FormField>
          ) : null}
          {writable && !isFamily && field.source !== 'default' ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                const reason = form.values.reason.trim();
                if (reason === '') {
                  form.serverErrors({ reason: ['Give the reason for the reset'] });
                  return;
                }
                if (await confirm({ title: `Reset ${field.key} to its default?`, danger: true })) await reset.run(reason, form.values.scope);
              }}
            >
              Reset to default
            </Button>
          ) : null}
        </Form>
        </div>
      )}
    </section>
  );
}

/** The scope id of the reads and writes, for a project whose keys take an environment or a custom scope. */
function ScopePicker({ scopes, onPick }: { scopes: string[]; onPick: (pick: ScopePick | null) => void }): ReactNode {
  const [scope, setScope] = useState(scopes[0] ?? '');
  const [id, setId] = useState('');
  return (
    <FormSection
      title="Scope"
      info="The values of one scope id, for example one team or another environment."
      columns={2}
      actions={
        <Button size="sm" variant="secondary" onClick={() => onPick(id.trim() === '' ? null : { scope, id: id.trim() })}>
          Show values
        </Button>
      }
    >
      <Select label="Scope name" value={scope} options={scopes.map((s) => ({ value: s, label: s }))} onChange={(e) => setScope(e.target.value)} />
      <Input label="Scope id" value={id} onChange={(e) => setId(e.target.value)} />
    </FormSection>
  );
}

/** The dynamic config editor. One form per key, family and member key, built from `describe()` of the config module. */
export default function Settings(): ReactNode {
  const { client } = useConsole();
  const [pick, setPick] = useState<ScopePick | null>(null);
  const poll = usePoll((signal) => client.get<SettingField[]>('/settings', pick ? { scope: pick.scope, id: pick.id } : undefined, signal), null, { key: pick ? `${pick.scope}:${pick.id}` : '' });
  const scopes = useMemo(() => pickableScopes(poll.data ?? []), [poll.data]);
  const modules = useMemo(() => {
    const out = new Map<string, SettingField[]>();
    for (const f of poll.data ?? []) out.set(f.module, [...(out.get(f.module) ?? []), f]);
    return [...out.entries()];
  }, [poll.data]);
  return (
    <>
      {scopes.length > 0 ? <ScopePicker scopes={scopes} onPick={setPick} /> : null}
      {modules.map(([module, fields]) => (
        <FormSection key={module} title={module}>
          {fields.map((f) => (
            <SettingForm key={`${f.key}:${JSON.stringify(f.effective)}:${pick?.scope ?? ''}:${pick?.id ?? ''}`} field={f} pick={pick} onSaved={poll.refresh} />
          ))}
        </FormSection>
      ))}
    </>
  );
}
