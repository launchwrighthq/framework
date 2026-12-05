import { listParam, type QueryPatch } from '../location.mts';
import type { ExperimentDetail } from '../types.mts';

export type UiMode = 'grid' | 'focus';
export type UiTheme = 'light' | 'dark';

/** The choices of the Lab UI toolbar. The query string keeps each one, so a link opens the same view. */
export interface UiSwitches {
  mode: UiMode;
  /** The variants on, in the order of the experiment. */
  variants: string[];
  /** The devices on. Focus mode shows the first. */
  devices: string[];
  platform: string;
  theme: UiTheme;
  locale: string;
  /** The states on. Grid mode shows each, focus mode the first. */
  states: string[];
  /** The variant of focus mode. */
  focus: string;
}

export interface UiChoices {
  variants: string[];
  devices: string[];
  platforms: string[];
  locales: string[];
  states: string[];
}

/** The states that each variant file exports, by variant id. A variant that is missing is not known yet. */
export type FoundStates = Readonly<Record<string, readonly string[]>>;

export const DEFAULT_UI_DEVICES = ['phone', 'desktop'];

/** The states of one variant: `meta.json` `ui.states` when it names them, else the found states of the variant. */
export function variantStates(detail: ExperimentDetail, found: FoundStates, variant: string): readonly string[] | undefined {
  return detail.meta.ui?.states ?? found[variant];
}

/** The state choices: `meta.json` `ui.states`, else every found state in the order of the variants. */
function stateChoices(detail: ExperimentDetail, found: FoundStates): string[] {
  if (detail.meta.ui?.states) return detail.meta.ui.states;
  const all = detail.experiment.variants.flatMap((v) => found[v.id] ?? []);
  return all.filter((state, i) => all.indexOf(state) === i);
}

export function uiChoices(detail: ExperimentDetail, found: FoundStates): UiChoices {
  return {
    variants: detail.experiment.variants.map((v) => v.id),
    devices: detail.devices.map((d) => d.name),
    platforms: detail.platforms.length > 0 ? detail.platforms : ['web'],
    locales: detail.locales,
    states: stateChoices(detail, found),
  };
}

/**
 * The states that the view shows for one variant: the states on that the variant has. A variant
 * without states, or with states not known yet, shows one frame with no state, and the frame
 * takes its first state.
 */
export function shownStates(switches: UiSwitches, own: readonly string[] | undefined): string[] {
  if (own === undefined || own.length === 0) return [''];
  return switches.states.filter((s) => own.includes(s));
}

function pick(value: string | null, allowed: readonly string[], fallback: string): string {
  return value !== null && allowed.includes(value) ? value : fallback;
}

function subset(value: string[] | null, allowed: readonly string[], fallback: readonly string[]): string[] {
  const chosen = (value ?? fallback).filter((v) => allowed.includes(v));
  return allowed.filter((v) => chosen.includes(v));
}

/**
 * The switcher values of the query, each checked against the choices, with the first view of
 * `meta.json` `ui` as default. Every state is on by default.
 */
export function readSwitches(query: URLSearchParams, detail: ExperimentDetail, found: FoundStates = {}): UiSwitches {
  const c = uiChoices(detail, found);
  const ui = detail.meta.ui;
  const devices = subset(listParam(query, 'device'), c.devices, ui?.devices ?? DEFAULT_UI_DEVICES);
  const states = subset(listParam(query, 'state'), c.states, c.states);
  return {
    mode: query.get('mode') === 'focus' ? 'focus' : 'grid',
    variants: subset(listParam(query, 'variants'), c.variants, c.variants),
    devices: devices.length > 0 ? devices : c.devices.slice(0, 1),
    platform: pick(query.get('platform'), c.platforms, ui?.platforms?.[0] ?? c.platforms[0] ?? 'web'),
    theme: query.get('theme') === 'dark' ? 'dark' : 'light',
    locale: pick(query.get('locale'), c.locales, c.locales[0] ?? ''),
    states: states.length > 0 ? states : c.states,
    focus: pick(query.get('variant'), c.variants, c.variants[0] ?? ''),
  };
}

/** The query keys of a change to the switchers. */
export function switchPatch(next: Partial<UiSwitches>): QueryPatch {
  const patch: QueryPatch = {};
  if (next.mode !== undefined) patch.mode = next.mode;
  if (next.variants !== undefined) patch.variants = next.variants.join(',');
  if (next.devices !== undefined) patch.device = next.devices.join(',');
  if (next.platform !== undefined) patch.platform = next.platform;
  if (next.theme !== undefined) patch.theme = next.theme;
  if (next.locale !== undefined) patch.locale = next.locale;
  if (next.states !== undefined) patch.state = next.states.join(',');
  if (next.focus !== undefined) patch.variant = next.focus;
  return patch;
}
