// The unsaved edits of one settings panel, and the changes that they make.
import type { SettingChange } from '../../services/setting-change.mts';
import { type SettingKey, settingKey, settingRow } from '../../services/setting-keys.mts';
import type { FleetState } from '../../services/state.mts';
import type { SavedValueView } from '../http/state.mts';
import { type FieldDef, inputsOf, parseField, SECTIONS } from './gpu-fields.mts';
import { modeOf, type Target } from './gpu-target.mts';
import { sourceText } from './gpu-text.mts';

export interface Draft {
  /** The edited boxes, by the id of the box. */
  texts: Readonly<Record<string, string>>;
  /** The fields whose live value goes. */
  inherit: readonly string[];
  mode?: string;
}

export const EMPTY_DRAFT: Draft = { texts: {}, inherit: [] };

export const isDirty = (draft: Draft): boolean => draft.mode !== undefined || draft.inherit.length > 0 || Object.keys(draft.texts).length > 0;

export interface DraftResult {
  changes: SettingChange[];
  /** What a box needs, by the field. */
  errors: Record<string, string>;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The edited boxes of a field, by currency. */
function editedTexts(state: FleetState, def: FieldDef, now: unknown, draft: Draft): Record<string, string> {
  const boxes = inputsOf(state, def, now).filter((box) => draft.texts[box.id] !== undefined);
  return Object.fromEntries(boxes.map((box) => [box.currency, draft.texts[box.id] as string]));
}

/** The changes of a draft. A box with the same value as before makes no change. */
export function draftChanges(state: FleetState, target: Target, draft: Draft): DraftResult {
  const result: DraftResult = { changes: [], errors: {} };
  const keyOf = (field: string): string => settingKey(target.level, target.name, field);
  if (draft.inherit.includes('mode')) result.changes.push({ key: keyOf('mode'), value: null });
  else if (draft.mode !== undefined && draft.mode !== modeOf(state, target)) result.changes.push({ key: keyOf('mode'), value: draft.mode });
  for (const def of SECTIONS[target.level].flatMap((section) => section.fields)) {
    if (draft.inherit.includes(def.field)) {
      result.changes.push({ key: keyOf(def.field), value: null });
      continue;
    }
    const now = settingRow(state, keyOf(def.field))?.value;
    const texts = editedTexts(state, def, now, draft);
    if (Object.keys(texts).length === 0) continue;
    const parsed = parseField(def, texts, now, state.currency[0] ?? 'USD');
    if ('error' in parsed) result.errors[def.field] = parsed.error;
    else if (!same(parsed.value, now)) result.changes.push({ key: keyOf(def.field), value: parsed.value });
  }
  return result;
}

export interface FieldSource {
  text: string;
  /** The value comes from a level above. */
  inherited: boolean;
  /** A live value of this environment, which "Use inherited" removes. */
  removable: boolean;
}

export interface SourceInput {
  state: FleetState;
  saved: readonly SavedValueView[];
  at: SettingKey;
  /** The name of a user id. */
  person: (id: string) => string;
  /** `2 hours ago` for an ISO time. */
  ago: (time: string) => string;
}

/** Where the value of a field comes from, and who saved it. */
export function fieldSource({ state, saved, at, person, ago }: SourceInput): FieldSource {
  const key = settingKey(at.level, at.name, at.field);
  const row = settingRow(state, key);
  const live = saved.find((value) => value.key === key);
  if (live !== undefined) {
    const where = live.scope === 'global' ? ' for every environment' : '';
    const pending = Date.parse(live.updatedAt) > Date.parse(state.at) ? '. The next pass uses it' : '';
    return { text: `Set live${where} by ${person(live.updatedBy)}, ${ago(live.updatedAt)}${pending}`, inherited: false, removable: live.scope === 'environment' };
  }
  if (row?.own && row.source === 'live') return { text: 'The live value is removed. The next pass uses the inherited one', inherited: true, removable: false };
  return { text: sourceText(row), inherited: row?.own !== true, removable: false };
}
