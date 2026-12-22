// What the config of a bot wants for each setup step, and how that compares with the receipt.
import { join } from 'node:path';
import { hashFile, pathKind } from '@launchwrighthq/kernel/fs';
import { type BotSetupConfig, botSetupConfig, type TelegramConfig } from '../../../config.mts';
import { type ReceiptEntry, type ReceiptPlace, type ReceiptSteps, readReceipt, receiptPath, SETUP_STEPS, type SetupStepName } from './receipt.mts';

/** A bot of config `telegram.bots` as a setup needs it. */
export interface SetupBot {
  /** Its name in config. */
  name: string;
  username: string;
  setup: BotSetupConfig;
}

export interface Wanted {
  values: Record<string, string>;
  /** The sha256 by path relative to the project root. Null when the project has no such file. */
  files: Record<string, string | null>;
}

/** The wanted values by step. Undefined for a step without a value in config. */
export type WantedSteps = Record<SetupStepName, Wanted | undefined>;

/** The key under `telegram.bots.<name>` that gives each step its value. */
export const STEP_CONFIG: Readonly<Record<SetupStepName, string>> = {
  create: 'setup.name',
  token: 'setup.tokenKey',
  inline: 'setup.inline',
  groups: 'setup.groups',
  'group-privacy': 'setup.groupPrivacy',
  'main-app': 'setup.mainApp',
  'privacy-link': 'setup.privacyUrl',
  'description-picture': 'setup.descriptionPicture',
  previews: 'setup.previews',
  splash: 'setup.splash',
  app: 'setup.app',
};

type Source = { values: Record<string, string>; files?: readonly string[] } | undefined;

const url = (value: string | undefined): Source => (value === undefined ? undefined : { values: { url: value } });
const toggle = (on: boolean | undefined): Source => (on === undefined ? undefined : { values: { state: on ? 'on' : 'off' } });

function sourcesOf({ username, setup: s }: SetupBot): Record<SetupStepName, Source> {
  return {
    create: s.name === undefined ? undefined : { values: { username, name: s.name } },
    token: { values: { key: s.tokenKey } },
    inline: typeof s.inline === 'string' ? { values: { state: 'on', placeholder: s.inline } } : toggle(s.inline),
    groups: toggle(s.groups),
    'group-privacy': toggle(s.groupPrivacy),
    'main-app': url(s.mainApp),
    'privacy-link': url(s.privacyUrl),
    'description-picture': s.descriptionPicture === undefined ? undefined : { values: {}, files: [s.descriptionPicture] },
    previews: s.previews === undefined ? undefined : { values: {}, files: s.previews },
    splash: s.splash === undefined ? undefined : { values: { colour: s.splash.colour }, files: [s.splash.icon] },
    app: s.app === undefined ? undefined : { values: { shortName: s.app.shortName, title: s.app.title, description: s.app.description, url: s.app.url }, files: [s.app.photo] },
  };
}

export async function wantedSteps(bot: SetupBot, root: string): Promise<WantedSteps> {
  const sources = sourcesOf(bot);
  const hash = async (path: string): Promise<[string, string | null]> => {
    const file = join(root, path);
    return [path, (await pathKind(file)) === 'file' ? await hashFile(file) : null];
  };
  const entries = SETUP_STEPS.map(async (step) => {
    const source = sources[step];
    return [step, source && { values: source.values, files: Object.fromEntries(await Promise.all((source.files ?? []).map(hash))) }] as const;
  });
  return Object.fromEntries(await Promise.all(entries)) as WantedSteps;
}

/** The order counts: BotFather shows media previews in the order of the upload. */
const sameKeys = (a: object, b: object): boolean => Object.keys(a).join('\n') === Object.keys(b).join('\n');

/**
 * True when the receipt entry holds what config wants now. A file that this machine does not have
 * counts as unchanged: a deployed app can carry the receipt without the uploads.
 */
export function matchesReceipt(entry: ReceiptEntry, want: Wanted): boolean {
  return (
    sameKeys(entry.values, want.values) &&
    sameKeys(entry.files, want.files) &&
    Object.entries(want.values).every(([k, v]) => entry.values[k] === v) &&
    Object.entries(want.files).every(([path, hash]) => hash === null || entry.files[path] === hash)
  );
}

/** What a receipt says about a step: set as config wants it, or set with other values. */
export interface ReceiptState {
  state: 'set' | 'changed';
  /** The time of the write. */
  at: string;
}
export type ReceiptStates = Partial<Record<SetupStepName, ReceiptState>>;

export function receiptStates(steps: ReceiptSteps, wanted: WantedSteps): ReceiptStates {
  const out: ReceiptStates = {};
  for (const step of SETUP_STEPS) {
    const entry = steps[step];
    if (entry === undefined) continue;
    const want = wanted[step];
    out[step] = { state: want === undefined || matchesReceipt(entry, want) ? 'set' : 'changed', at: entry.at };
  }
  return out;
}

/** The receipt states of one bot, for the checklist. */
export async function botReceiptStates(place: Omit<ReceiptPlace, 'bot'>, bot: SetupBot): Promise<ReceiptStates> {
  const steps = await readReceipt(receiptPath({ ...place, bot: bot.name }), bot.username);
  return Object.keys(steps).length === 0 ? {} : receiptStates(steps, await wantedSteps(bot, place.root));
}

/**
 * Reads the receipt states of the config bot `name` for the username that `getMe` answers. `env` is
 * the environment name, `local` when the app has none.
 */
export function configReceipts(cfg: Pick<TelegramConfig, 'bots' | 'receiptsDir'>, name: string, place: { root: string; env: string | undefined }): (username: string) => Promise<ReceiptStates> {
  const setup = cfg.bots[name]?.setup ?? botSetupConfig.parse({});
  return (username) => botReceiptStates({ root: place.root, dir: cfg.receiptsDir, env: place.env ?? 'local' }, { name, username, setup });
}
