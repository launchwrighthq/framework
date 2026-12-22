// The receipt of a bot setup: what `lw tg setup` set in BotFather, for the settings that no Bot API
// method reads. One file per bot and environment, `<receiptsDir>/<env>/<bot>.json`. It holds the
// values, the sha256 of each file and the time, and never a token.
import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { readJsonOrNull } from '@launchwrighthq/kernel/fs';

/** The steps of a setup, in the order of a run. */
export const SETUP_STEPS = ['create', 'token', 'inline', 'groups', 'group-privacy', 'main-app', 'privacy-link', 'description-picture', 'previews', 'splash', 'app'] as const;
export type SetupStepName = (typeof SETUP_STEPS)[number];

const entrySchema = z.object({
  values: z.record(z.string(), z.string()),
  /** The path of each file, relative to the project root, with its sha256. */
  files: z.record(z.string(), z.string()),
  at: z.iso.datetime(),
});
export type ReceiptEntry = z.infer<typeof entrySchema>;

const receiptSchema = z.object({
  bot: z.string(),
  username: z.string(),
  steps: z.partialRecord(z.enum(SETUP_STEPS), entrySchema),
});
export type SetupReceipt = z.infer<typeof receiptSchema>;
export type ReceiptSteps = SetupReceipt['steps'];

export interface ReceiptPlace {
  /** The project root. */
  root: string;
  /** Config `telegram.receiptsDir`. */
  dir: string;
  env: string;
  /** The name of the bot in config. */
  bot: string;
}

export const receiptPath = ({ root, dir, env, bot }: ReceiptPlace): string => join(resolve(root, dir), env, `${bot}.json`);

/** Telegram writes a username as its owner typed it, and its case says nothing. */
export const sameUsername = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Names the file by its environment and bot: the console shows the message, and a full path tells about the server. */
function badReceipt(path: string, reason: string, cause: unknown): LaunchwrightError {
  const file = join(basename(dirname(path)), basename(path));
  return new LaunchwrightError('telegram.setup.receipt', `The setup receipt ${file} in telegram.receiptsDir ${reason}`, { cause, context: { file } });
}

/**
 * The steps that the receipt at `path` holds for the bot `username`. A receipt of another username
 * counts as none. Throws `telegram.setup.receipt` for a file that is no receipt.
 */
export async function readReceipt(path: string, username: string): Promise<ReceiptSteps> {
  const raw = await readJsonOrNull(path).catch((err: unknown) => {
    throw badReceipt(path, 'cannot be read as JSON.', err);
  });
  if (raw === null) return {};
  const parsed = receiptSchema.safeParse(raw);
  if (!parsed.success) throw badReceipt(path, `has another shape: ${z.prettifyError(parsed.error)}`, parsed.error);
  return sameUsername(parsed.data.username, username) ? parsed.data.steps : {};
}

/** Writes a temp file beside the receipt, then renames it: a run that stops in between keeps the old receipt. */
export async function writeReceipt(path: string, receipt: SetupReceipt): Promise<void> {
  const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temp, `${JSON.stringify(receipt, null, 2)}\n`);
    await rename(temp, path);
  } catch (err) {
    await rm(temp, { force: true });
    throw badReceipt(path, `cannot be written: ${messageOf(err)}`, err);
  }
}
