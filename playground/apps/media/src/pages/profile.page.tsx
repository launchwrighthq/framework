/** @jsxImportSource solid-js */
import type { RawApi } from '@launchwrighthq/client';
import { head as defineHead, loader, type PageProps } from '@launchwrighthq/client/solid';
import { Alert, Avatar, Button, Select, Toggle } from '@launchwrighthq/ui/solid';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import Crown from 'lucide-solid/icons/crown';
import LogOut from 'lucide-solid/icons/log-out';
import MessageCircle from 'lucide-solid/icons/message-circle';
import { useNavigate } from '@solidjs/router';
import { createSignal, Show } from 'solid-js';
import { authClient, readMe } from '../auth.mts';
import { useHostBack } from '../components/host-back.tsx';
import { href } from '../screens.mts';
import { coins, HISTORY, saved } from '../state.mts';

/** The reader of `GET /me`. A Mini App document knows no reader before sign-in. */
export const load = loader(async ({ api, mini }) => ({ me: mini ? undefined : await readMe(api as RawApi) }));

export const head = defineHead(() => ({ title: 'Profile' }));

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'ru', label: 'Русский' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
];

function SignOut() {
  const navigate = useNavigate();
  const [failure, setFailure] = createSignal<string | undefined>();
  const [busy, setBusy] = createSignal(false);
  const signOut = async () => {
    setBusy(true);
    setFailure(undefined);
    try {
      await authClient.signOut();
      navigate(href('auth/sign-in'));
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button class="media-button media-button--dark" variant="secondary" loading={busy()} onClick={() => void signOut()}>
        <LogOut size={18} aria-hidden="true" />
        Sign out
      </Button>
      <Show when={failure()}>{(text) => <Alert tone="error">The sign-out did not finish: {text()}</Alert>}</Show>
    </>
  );
}

/** The reader: avatar and name, counts, settings rows, language and sign-out. */
export default function Profile(props: PageProps<typeof load>) {
  useHostBack();
  const name = () => props.data.me?.displayName ?? 'Guest';
  return (
    <main class="media-page media-profile">
      <div class="media-profile__head">
        <Avatar name={name()} size="lg" />
        <div>
          <h1>{name()}</h1>
          <Show when={props.data.me} fallback={<a href={href('auth/sign-in')}>Sign in to keep your library</a>}>
            <span class="media-chip">Member</span>
          </Show>
        </div>
      </div>
      <dl class="media-profile__counts">
        <div>
          <dt>Saved</dt>
          <dd>{saved().length}</dd>
        </div>
        <div>
          <dt>Watched</dt>
          <dd>{HISTORY.length}</dd>
        </div>
        <div>
          <dt>Coins</dt>
          <dd>{coins()}</dd>
        </div>
      </dl>
      <div class="media-settings">
        <a class="media-settings__row" href={href('plans')}>
          <Crown size={20} aria-hidden="true" />
          <span>Plus membership</span>
          <ChevronRight size={18} aria-hidden="true" />
        </a>
        <div class="media-settings__row">
          <Toggle label="New episode alerts" defaultChecked />
        </div>
        <div class="media-settings__row">
          <Toggle label="Play the next episode" defaultChecked />
        </div>
        <div class="media-settings__row">
          <Select label="Language" options={LANGUAGES} value={props.locale} />
        </div>
        <a class="media-settings__row" href="mailto:help@example.com" rel="external">
          <MessageCircle size={20} aria-hidden="true" />
          <span>Help and feedback</span>
          <ChevronRight size={18} aria-hidden="true" />
        </a>
      </div>
      <SignOut />
    </main>
  );
}
