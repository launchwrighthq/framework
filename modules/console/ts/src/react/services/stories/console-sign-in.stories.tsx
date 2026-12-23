import { action, boolean, defineStory, select, type Story, text } from '@launchwrighthq/ui/stories';
import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { ConsoleApiError } from '../client.mts';
import { english } from '../i18n.mts';
import { ConsoleSignIn } from '../sign-in.tsx';
import type { ConsoleSignInClient } from '../sign-in-client.mts';
import { PageStage, SAMPLE_LOGO, sampleCall } from './page-samples.mts';

/** The refusal codes of `auth` that the form has a sentence for, by the name in the panel. */
const REFUSALS: Readonly<Record<string, [status: number, code: string]>> = {
  'wrong password': [401, 'auth.credentials.invalid'],
  'blocked account': [403, 'auth.user.blocked'],
  'too many tries': [429, 'auth.rate.limited'],
};
const OUTCOMES = ['signed in', 'two-step check', ...Object.keys(REFUSALS), 'no answer'];

interface SignInStoryProps {
  brand: string;
  logo: boolean;
  passwordOn: boolean;
  names: boolean;
  outcome: string;
  codeValid: boolean;
  sent: boolean;
  onSignedIn: () => void;
}

function clientOf({ passwordOn, names, outcome, codeValid }: Pick<SignInStoryProps, 'passwordOn' | 'names' | 'outcome' | 'codeValid'>): ConsoleSignInClient {
  const methods = passwordOn ? ['password'] : ['magic-link'];
  return {
    methods: async () => methods,
    options: async () => ({ methods, names }),
    password: async () => {
      const refusal = REFUSALS[outcome];
      if (refusal !== undefined) throw new ConsoleApiError(...refusal, outcome);
      await sampleCall(outcome === 'no answer');
      return outcome === 'two-step check' ? 'totp' : 'session';
    },
    totp: async () => {
      if (!codeValid) throw new ConsoleApiError(401, 'auth.totp.invalid', 'The code is not valid.');
    },
  };
}

function SignInSample({ brand, logo, passwordOn, names, outcome, codeValid, sent, onSignedIn }: SignInStoryProps): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const client = useMemo(() => clientOf({ passwordOn, names, outcome, codeValid }), [passwordOn, names, outcome, codeValid]);
  useEffect(() => {
    // An event from a script skips the check of the required fields, so the empty form goes out.
    if (sent) box.current?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  }, [sent]);
  return (
    <div ref={box} style={{ height: '100%' }}>
      <ConsoleSignIn client={client} t={english} onSignedIn={onSignedIn} brand={logo ? { name: brand, logo: SAMPLE_LOGO } : brand} />
    </div>
  );
}

function ConsoleSignInStory(props: SignInStoryProps): ReactNode {
  return (
    <PageStage box="screen">
      <SignInSample key={JSON.stringify(props)} {...props} />
    </PageStage>
  );
}

export const consoleSignInStories: Story[] = [
  defineStory<unknown>({
    id: 'console-sign-in',
    group: 'Client',
    component: ConsoleSignIn,
    render: ConsoleSignInStory,
    from: '@launchwrighthq/console/react',
    layout: 'fill',
    about: 'The sign-in screen of the console: the email and the password, then the code of an authenticator app when the account needs one. This story uses a sample client, so any text signs in and no text leaves the frame.',
    controls: {
      brand: text('Console', { type: 'ConsoleBrandOption', about: 'The name over the card. Its first letter is the mark.' }),
      logo: boolean(false, { about: 'Of the sample: gives the brand as a name with a logo image.' }),
      passwordOn: boolean(true, { about: 'Of the sample: the password method is on. Off shows a warning.' }),
      names: boolean(false, { about: 'Of the sample: the server takes a user name in place of an email.' }),
      outcome: select(OUTCOMES, 'signed in', { about: 'Of the sample: what the server answers to the password.' }),
      codeValid: boolean(true, { about: 'Of the sample: the server takes the code of the two-step check.' }),
      sent: boolean(false, { about: 'Of the sample: sends the form on load, so the answer shows at once.' }),
      onSignedIn: action('onSignedIn', { about: 'Called after the server set the session.' }),
    },
    presets: {
      'two-step check': { outcome: 'two-step check', sent: true },
      'wrong password': { outcome: 'wrong password', sent: true },
      'too many tries': { outcome: 'too many tries', sent: true },
      'no answer': { outcome: 'no answer', sent: true },
      'user names': { names: true },
      'password is off': { passwordOn: false },
      'with logo': { logo: true },
    },
  }),
];
