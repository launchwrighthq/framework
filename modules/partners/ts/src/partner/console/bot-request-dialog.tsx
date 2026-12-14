/** @jsxImportSource react */
// The bot request form and the edit of a bot: name, username with a live check against our bots and
// Telegram, welcome art, welcome message (auto, or a text and a button), a note for the reviewer,
// and the chat preview beside it. A new bot sends a `bot` request; an edit of a live bot sends a
// `bot_update` request with the whole face.
import { useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Button, Dialog, Input, Select, Textarea } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useState } from 'react';
import { type ArtChoice, ArtField, AUTO_ART } from './bot-art.tsx';
import { BOT_REFUSALS, type BotWire, type UsernameCheck } from './bot-parts.tsx';
import { ChatPreview } from './chat-preview.tsx';
import { usePartnerScope } from './scope.tsx';

export const BOT_LIMITS = { nameMin: 3, nameMax: 64, text: 1_000, button: 24, note: 500 } as const;
/** A Telegram bot username: 5 to 32 characters, a letter first, `bot` last. */
export const BOT_USERNAME = /^[A-Za-z][A-Za-z0-9_]{1,28}[Bb][Oo][Tt]$/;

export interface BotForm {
  name: string;
  username: string;
  art: ArtChoice;
  custom: boolean;
  text: string;
  button: string;
  note: string;
}

const formOf = (bot: BotWire | undefined): BotForm => ({
  name: bot?.name ?? '',
  username: bot?.username ?? bot?.suggestedUsername ?? '',
  art: bot?.art == null ? AUTO_ART : { art: bot.art, preview: null, fileName: bot.art.kind === 'upload' ? bot.art.key.split('/').pop() ?? null : null },
  custom: (bot?.welcomeText ?? null) !== null,
  text: bot?.welcomeText ?? '',
  button: bot?.welcomeButton ?? '',
  note: bot?.note ?? '',
});

const plain = (u: string): string => u.trim().replace(/^@/, '');

/** The field errors of a form, by field. The username check adds its own. */
export function formErrors(f: BotForm, check: UsernameCheck | null, { usernameFixed }: { usernameFixed: boolean }): Partial<Record<'name' | 'username' | 'text' | 'button' | 'note', string>> {
  const out: Partial<Record<'name' | 'username' | 'text' | 'button' | 'note', string>> = {};
  const name = f.name.trim();
  if (name.length < BOT_LIMITS.nameMin || name.length > BOT_LIMITS.nameMax) out.name = 'A bot name has 3 to 64 characters.';
  if (!usernameFixed && (!BOT_USERNAME.test(plain(f.username)) || check?.state === 'invalid')) out.username = '5 to 32 Latin letters, digits or _, starting with a letter and ending in bot.';
  else if (!usernameFixed && check?.state === 'taken') out.username = 'Taken on Telegram. Try another username.';
  else if (!usernameFixed && (check?.state === 'ours' || check?.requested === true)) out.username = 'Another bot or request has this username. Try another one.';
  if (f.custom && f.text.trim() === '') out.text = 'A custom welcome needs a text.';
  if (f.text.length > BOT_LIMITS.text) out.text = 'A welcome has 1,000 characters at most.';
  if (f.button.length > BOT_LIMITS.button) out.button = 'A button has 24 characters at most.';
  if (f.note.length > BOT_LIMITS.note) out.note = 'A note has 500 characters at most.';
  return out;
}

/** The body of the request or edit route. */
export function bodyOfForm(f: BotForm, { usernameFixed }: { usernameFixed: boolean }): Record<string, unknown> {
  return {
    name: f.name.trim(),
    welcomeText: f.custom ? f.text.trim() : null,
    welcomeButton: f.custom && f.button.trim() !== '' ? f.button.trim() : null,
    art: f.art.art,
    ...(usernameFixed ? {} : { suggestedUsername: plain(f.username) }),
    note: f.note.trim() === '' ? null : f.note.trim(),
  };
}

/** The check of a username, 400 ms after the last key. */
function useUsernameCheck(username: string, except: string | undefined, skip: boolean): UsernameCheck | null {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [typed, setTyped] = useState(plain(username));
  useEffect(() => {
    const t = setTimeout(() => setTyped(plain(username)), 400);
    return () => clearTimeout(t);
  }, [username]);
  const off = skip || !BOT_USERNAME.test(typed);
  const read = usePoll((signal) => client.get<UsernameCheck>(scope.path('/bots/username'), { u: typed, ...(except !== undefined ? { except } : {}) }, signal), null, { key: `${scope.path('')}:${typed}`, skip: off });
  return off || typed !== plain(username) ? null : (read.data ?? null);
}

function CheckLine({ check, error }: { check: UsernameCheck | null; error: string | undefined }): ReactNode {
  if (error !== undefined) return null;
  if (check === null) return <p className="lw-partners-muted">5 to 32 Latin letters, digits or _, ending in bot.</p>;
  if (check.state === 'free') return <p className="lw-partners-check-ok">Available</p>;
  return <p className="lw-partners-muted">Telegram did not answer. The operator checks it again.</p>;
}

function WelcomeFields({ f, set, errors }: { f: BotForm; set: (p: Partial<BotForm>) => void; errors: ReturnType<typeof formErrors> }): ReactNode {
  return (
    <>
      <Select
        label="Welcome message"
        options={[
          { value: 'auto', label: 'Auto' },
          { value: 'custom', label: 'Custom' },
        ]}
        value={f.custom ? 'custom' : 'auto'}
        onChange={(e) => set({ custom: e.target.value === 'custom' })}
      />
      {f.custom ? (
        <>
          <Textarea label="Text" hint={`${f.text.length} of ${BOT_LIMITS.text}`} rows={4} value={f.text} error={errors.text} onChange={(e) => set({ text: e.currentTarget.value })} />
          <Input label="Button" hint={`${f.button.length} of ${BOT_LIMITS.button}`} value={f.button} error={errors.button} onChange={(e) => set({ button: e.currentTarget.value })} />
        </>
      ) : (
        <p className="lw-partners-muted">The product's card in each reader's language.</p>
      )}
    </>
  );
}

export interface BotRequestDialogProps {
  /** The bot to edit, or undefined for a new request. */
  bot?: BotWire;
  onClose: () => void;
  onDone: (bot: BotWire) => void;
}

export function BotRequestDialog({ bot, onClose, onDone }: BotRequestDialogProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [f, setF] = useState<BotForm>(() => formOf(bot));
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<BotForm>): void => setF((was) => ({ ...was, ...patch }));
  const usernameFixed = bot !== undefined && bot.username !== null;
  const check = useUsernameCheck(f.username, bot?.id, usernameFixed);
  const errors = formErrors(f, check, { usernameFixed });
  const live = bot?.editMode === 'request';
  const save = useWrite(
    () => (bot === undefined ? client.post<BotWire>(scope.path('/bots'), bodyOfForm(f, { usernameFixed: false })) : client.request<BotWire>('PATCH', scope.path(`/bots/${bot.id}`), { body: bodyOfForm(f, { usernameFixed }) })),
    { done: bot === undefined ? 'The request is sent.' : live ? 'The edit is sent for review.' : 'The bot is saved.', refusals: BOT_REFUSALS, onDone },
  );
  const send = (): void => {
    setTried(true);
    if (Object.keys(errors).length === 0) void save.run();
  };
  const shown: ReturnType<typeof formErrors> = tried ? errors : errors.username === undefined || f.username.trim() === '' ? {} : { username: errors.username };
  return (
    <Dialog open onClose={onClose} title={bot === undefined ? 'Request a bot' : `Edit ${bot.name}`} className="lw-partners-wide-dialog">
      <div className="lw-partners-bot-form">
        <div className="lw-partners-fieldset">
          <Input label="Bot name" hint="3 to 64 characters." maxLength={BOT_LIMITS.nameMax} value={f.name} error={shown.name} onChange={(e) => set({ name: e.currentTarget.value })} />
          <Input label="Username" value={f.username} readOnly={usernameFixed} error={shown.username} onChange={(e) => set({ username: e.currentTarget.value })} />
          {usernameFixed ? null : <CheckLine check={check} error={shown.username} />}
          <ArtField value={f.art} onChange={(art) => set({ art })} />
          <WelcomeFields f={f} set={set} errors={shown} />
          <Textarea label="Note for the reviewer (optional)" rows={2} value={f.note} error={shown.note} onChange={(e) => set({ note: e.currentTarget.value })} />
          {live ? <p className="lw-partners-muted">The bot is live. An operator reviews the whole new face before it changes.</p> : null}
        </div>
        <ChatPreview name={f.name.trim() === '' ? 'Your bot' : f.name.trim()} card={{ image: f.art.preview, artTitle: f.name.trim() || 'Your bot', text: f.custom ? f.text || null : null, button: f.custom && f.button.trim() !== '' ? f.button : null, video: f.art.art?.kind === 'upload' && f.art.art.media === 'video' }} />
      </div>
      <div className="lw-console-actions">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={send} disabled={save.busy}>
          {bot === undefined ? 'Send request' : live ? 'Send for review' : 'Save'}
        </Button>
      </div>
    </Dialog>
  );
}
