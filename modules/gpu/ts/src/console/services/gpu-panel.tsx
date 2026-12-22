/** @jsxImportSource react */
// The settings panel of a group, a pool, a card type, a supplier, a service, the defaults or the
// environment. Each field shows its value and where it comes from.
import { Icon, useConsole, useUnsavedClose } from '@launchwrighthq/console/react';
import { Alert, Button, Input, relativeTime, Select, Sheet, StatusBadge, useNow, useOverlayClose } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { moneyText } from '../../services/money-text.mts';
import type { SettingChange } from '../../services/setting-change.mts';
import { settingKey, settingRow } from '../../services/setting-keys.mts';
import type { FleetState } from '../../services/state.mts';
import { ownValues } from '../../services/stop-preview.mts';
import type { SavedValueView } from '../http/state.mts';
import { type Draft, draftChanges, EMPTY_DRAFT, fieldSource, type FieldSource, isDirty } from './gpu-draft.mts';
import { boxText, cardPrice, type FieldDef, fieldDef, type FieldInput, inputsOf, MODE_LEVELS, MODES, SECTIONS } from './gpu-fields.mts';
import { exceptionText } from './gpu-review-text.mts';
import { modeOf, type Target } from './gpu-target.mts';
import { limitStatus, listText, mainCurrency } from './gpu-text.mts';

export interface PanelProps {
  state: FleetState;
  saved: readonly SavedValueView[];
  target: Target;
  /** False: every field is read-only. */
  editable: boolean;
  person: (id: string) => string;
  onClose: () => void;
  onReview: (changes: SettingChange[]) => void;
}

interface FieldProps extends PanelProps {
  def: FieldDef;
  draft: Draft;
  error: string | undefined;
  setDraft: (next: Draft) => void;
}

const without = (record: Readonly<Record<string, string>>, ids: readonly string[]): Record<string, string> => Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)));

function useSource(props: PanelProps, field: string): FieldSource {
  const now = useNow();
  return fieldSource({ state: props.state, saved: props.saved, at: { ...props.target, field }, person: props.person, ago: (time) => relativeTime(Date.parse(time), now, 'en') });
}

/** The source of a value, with the control that drops a live value. */
function SourceLine({ source, dropped, editable, label, onToggle }: { source: FieldSource; dropped: boolean; editable: boolean; label: string; onToggle: () => void }): ReactNode {
  return (
    <div className="lw-gpu-source">
      <span>{dropped ? 'The inherited value applies after the save' : source.text}</span>
      {editable && source.removable ? (
        <button type="button" className="lw-gpu-link" aria-label={`${dropped ? 'Keep own value' : 'Use inherited'}: ${label}`} onClick={onToggle}>
          {dropped ? 'Keep own value' : 'Use inherited'}
        </button>
      ) : null}
    </div>
  );
}

function emptyText(def: FieldDef): string {
  if (def.none) return 'No limit';
  return def.kind === 'list' ? 'Any' : 'Not set';
}

/** The text of a box with no edit. A price with no value of its own shows the one of the card type. */
function shownText(state: FleetState, target: Target, def: FieldDef, value: unknown, box: FieldInput): string {
  const price = def.field === 'max_price_minor' && (value ?? null) === null ? cardPrice(state, target.level, target.name) : undefined;
  return price === undefined ? boxText(def, value, box.currency) : moneyText(price.minor, box.currency);
}

function SettingField(props: FieldProps): ReactNode {
  const { state, target, def, draft, setDraft, editable, error } = props;
  const value = settingRow(state, settingKey(target.level, target.name, def.field))?.value;
  const found = useSource(props, def.field);
  const price = def.field === 'max_price_minor' && (value ?? null) === null ? cardPrice(state, target.level, target.name) : undefined;
  const source = price === undefined ? found : { ...found, text: `From card type ${price.card}` };
  const boxes = inputsOf(state, def, value);
  const dropped = draft.inherit.includes(def.field);
  const edited = boxes.some((box) => draft.texts[box.id] !== undefined);
  const edit = (id: string, text: string, before: string): void => {
    const texts = text === before ? without(draft.texts, [id]) : { ...draft.texts, [id]: text };
    setDraft({ ...draft, texts, inherit: draft.inherit.filter((field) => field !== def.field) });
  };
  const toggle = (): void => {
    const inherit = dropped ? draft.inherit.filter((field) => field !== def.field) : [...draft.inherit, def.field];
    setDraft({ ...draft, texts: without(draft.texts, boxes.map((box) => box.id)), inherit });
  };
  return (
    <div className="lw-gpu-field" data-inherited={(source.inherited && !edited) || dropped ? 'true' : undefined}>
      {boxes.map((box) => {
        const before = shownText(state, target, def, value, box);
        const text = dropped ? '' : (draft.texts[box.id] ?? before);
        if (def.kind !== 'choice') {
          const hint = dropped ? 'Inherited' : emptyText(def);
          return <Input key={box.id} label={box.label} value={text} placeholder={hint} disabled={!editable} error={error} onChange={(event) => edit(box.id, event.currentTarget.value, before)} />;
        }
        const placeholder = text === '' ? { placeholder: dropped ? 'Inherited' : 'Not set' } : {};
        return (
          <Select key={box.id} label={box.label} value={text} options={[...(def.options ?? [])]} disabled={!editable} error={error} {...placeholder} onChange={(event) => edit(box.id, event.currentTarget.value, before)} />
        );
      })}
      <SourceLine source={source} dropped={dropped} editable={editable} label={def.label} onToggle={toggle} />
    </div>
  );
}

function ModeField(props: Omit<FieldProps, 'def' | 'error'>): ReactNode {
  const { state, target, draft, setDraft, editable } = props;
  const source = useSource(props, 'mode');
  const dropped = draft.inherit.includes('mode');
  return (
    <div className="lw-gpu-field lw-gpu-mode">
      <Select
        label="Mode"
        value={dropped ? 'run' : (draft.mode ?? modeOf(state, target))}
        options={[...MODES]}
        disabled={!editable}
        onChange={(event) => setDraft({ ...draft, mode: event.currentTarget.value, inherit: draft.inherit.filter((field) => field !== 'mode') })}
      />
      {source.inherited ? null : (
        <SourceLine
          source={source}
          dropped={dropped}
          editable={editable}
          label="Mode"
          onToggle={() => setDraft({ texts: draft.texts, inherit: dropped ? draft.inherit.filter((field) => field !== 'mode') : [...draft.inherit, 'mode'] })}
        />
      )}
    </div>
  );
}

/** The sentences about the groups and pools that keep their own values. */
function exceptionLines(state: FleetState, target: Target): string[] {
  const fields = SECTIONS[target.level].flatMap((section) => section.fields).map((def) => def.field);
  const byField = fields.map((field) => ownValues(state, settingKey(target.level, target.name, field)));
  if (target.level === 'group') return byField.flat().map((own) => exceptionText(state, own));
  return byField
    .filter((own) => own.length > 0)
    .map((own) => `${listText(own.map((o) => o.name))} ${own.length === 1 ? 'has its' : 'have their'} own value for "${fieldDef(own[0]?.field ?? '')?.label ?? ''}".`);
}

function PanelBody(props: PanelProps): ReactNode {
  const { state, target, editable, onReview } = props;
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const close = useOverlayClose() ?? props.onClose;
  useUnsavedClose(isDirty(draft));
  const { changes, errors } = draftChanges(state, target, draft);
  const lines = exceptionLines(state, target);
  return (
    <div className="lw-gpu-panel">
      {SECTIONS[target.level].map((section, place) => (
        <section key={section.title} className="lw-gpu-section" aria-label={section.title}>
          <div className="lw-gpu-head">
            <h3>{section.title}</h3>
            {place === 0 && MODE_LEVELS.includes(target.level) ? <ModeField {...props} draft={draft} setDraft={setDraft} /> : null}
          </div>
          <div className="lw-gpu-fields">
            {section.fields.map((def) => (
              <SettingField key={def.field} {...props} def={def} draft={draft} setDraft={setDraft} error={errors[def.field]} />
            ))}
          </div>
        </section>
      ))}
      {lines.length === 0 ? null : (
        <Alert tone="neutral">
          {lines.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </Alert>
      )}
      <div className="lw-gpu-footer">
        <Button variant="secondary" onClick={close}>
          {editable ? 'Cancel' : 'Close'}
        </Button>
        {editable ? (
          <Button disabled={changes.length === 0 || Object.keys(errors).length > 0} onClick={() => onReview(changes)}>
            Review changes
          </Button>
        ) : null}
      </div>
    </div>
  );
}

const TITLES: Partial<Record<Target['level'], string>> = { limit: 'All GPUs', defaults: 'Defaults' };

function panelLine(state: FleetState, target: Target): string {
  const place = `in ${state.environment}`;
  const pool = state.pools.find((p) => target.level === 'pool' && p.name === target.name);
  if (pool !== undefined) return `Pool of group ${pool.group}, ${place}`;
  switch (target.level) {
    case 'group': {
      const pools = state.groups.find((group) => group.name === target.name)?.pools ?? [];
      return pools.length === 0 ? `No pool, ${place}` : `${pools.length === 1 ? 'Pool' : 'Pools'} ${listText(pools)}, ${place}`;
    }
    case 'limit':
      return `The limits of every machine ${place}`;
    case 'defaults':
      return `The values of each group and pool that sets none of its own, ${place}`;
    case 'card':
      return `Card type, prices in ${mainCurrency(state)}, ${place}`;
    default:
      return `${target.level === 'supplier' ? 'Supplier' : 'Service'}, ${place}`;
  }
}

export function SettingsPanel(props: PanelProps): ReactNode {
  const { t } = useConsole();
  const { state, target } = props;
  const limit = state.limits.find((l) => (target.level === 'limit' ? l.level === 'environment' : l.level === target.level && l.name === target.name));
  const status = limit === undefined ? undefined : limitStatus(state, limit);
  return (
    <Sheet
      open
      onClose={props.onClose}
      closeLabel={t('console.form.close')}
      className="lw-gpu-sheet"
      title={
        <span className="lw-gpu-title">
          {TITLES[target.level] ?? target.name} {status === undefined ? null : <StatusBadge tone={status.tone}>{status.text}</StatusBadge>}
        </span>
      }
      description={panelLine(state, target)}
    >
      <PanelBody {...props} />
    </Sheet>
  );
}

/** The mark before a line of text on the page. */
export function InfoLine({ children }: { children: ReactNode }): ReactNode {
  return (
    <div className="lw-gpu-note">
      <Icon name="info" size={16} />
      {children}
    </div>
  );
}
