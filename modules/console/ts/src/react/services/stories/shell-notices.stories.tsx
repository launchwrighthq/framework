import type { ToastInput } from '@launchwrighthq/ui/react';
import { action, boolean, defineStory, select, type Story, text } from '@launchwrighthq/ui/stories';
import { type ReactNode, useEffect, useMemo } from 'react';
import type { Me } from '../../../services/wire.mts';
import { bundleRelease } from '../bundle-stamp.mts';
import { ConsoleContext, useConsole } from '../context.tsx';
import { ImpersonationBanner, isBundleStale, ReleaseToast } from '../shell.tsx';
import { PageStage, sampleCall } from './page-samples.mts';
import { STORY_ME, StoryConsole } from './story-console.tsx';

const FROM = '@launchwrighthq/console/react';

interface BannerStoryProps {
  session: 'act as user' | 'log in as';
  user: string;
  organisation: string;
  operator: string;
  canStop: boolean;
  end: 'works' | 'fails';
  close: () => void;
}

function sessionOf({ session, user, organisation, operator, canStop }: BannerStoryProps): Partial<Me> {
  if (session === 'log in as') return { loginAs: { org: organisation, operator: operator === '' ? null : operator } };
  return { actor: { ...STORY_ME.actor, userId: user, impersonatorId: 'operator-1' }, modules: canStop ? ['console', 'auth'] : ['console'] };
}

function ImpersonationBannerStory(props: BannerStoryProps): ReactNode {
  const fails = props.end === 'fails';
  return (
    <StoryConsole
      key={JSON.stringify(props)}
      me={sessionOf(props)}
      answer={() => {
        if (fails) throw new Error('The server did not answer.');
        return {};
      }}
    >
      <PageStage>
        <ImpersonationBanner signOut={() => sampleCall(fails)} close={props.close} />
      </PageStage>
    </StoryConsole>
  );
}

interface ReleaseStoryProps {
  newRelease: boolean;
  onReload: () => void;
}

const SAMPLE_KEY = 'story.release';

/** `ReleaseToast` with a Reload that calls the action and leaves the frame as it is. */
function ReleaseSample({ onReload }: Pick<ReleaseStoryProps, 'onReload'>): ReactNode {
  const value = useConsole();
  const { me, t, toasts } = value;
  const safe = useMemo(() => {
    const push = (input: ToastInput): string => toasts.push(input.action === undefined ? input : { ...input, action: { ...input.action, onClick: onReload } });
    return { ...value, toasts: { ...toasts, push } };
  }, [value, toasts, onReload]);
  const differs = me.release !== bundleRelease();
  const silent = differs && !isBundleStale(bundleRelease(), me.release);
  useEffect(() => {
    // A bundle with no release id never counts as old, so the sample shows the same toast itself.
    if (!silent) return undefined;
    safe.toasts.push({ message: t('console.shell.release'), tone: 'info', key: SAMPLE_KEY, persistent: true, action: { label: t('console.shell.reload'), onClick: onReload } });
    return () => toasts.clear(SAMPLE_KEY);
  }, [silent, safe, toasts, t, onReload]);
  return (
    <ConsoleContext.Provider value={safe}>
      <ReleaseToast />
      <p>{differs ? 'The server runs a newer release than this page.' : 'The server runs the release of this page, so no toast shows.'}</p>
    </ConsoleContext.Provider>
  );
}

function ReleaseToastStory({ newRelease, onReload }: ReleaseStoryProps): ReactNode {
  return (
    <StoryConsole key={String(newRelease)} me={{ release: newRelease ? '241-d4e5f6a' : bundleRelease() }}>
      <PageStage>
        <ReleaseSample onReload={onReload} />
      </PageStage>
    </StoryConsole>
  );
}

export const shellNoticesStories: Story[] = [
  defineStory<unknown>({
    id: 'impersonation-banner',
    group: 'Feedback',
    component: ImpersonationBanner,
    render: ImpersonationBannerStory,
    from: FROM,
    layout: 'fill',
    about: 'The banner over every page while an operator acts as another user, or is in the console of an organisation. A normal session draws nothing. Its button ends the session, and a failure shows a toast.',
    controls: {
      session: select(['act as user', 'log in as'], 'act as user', { about: 'Of the sample: the kind of the session.' }),
      user: text('user-204', { about: 'Of the sample: the id of the user that the operator acts as.' }),
      canStop: boolean(true, { about: 'Of the sample: the auth module is installed. Without it the banner of "act as user" has no button.' }),
      organisation: text('North office', { about: 'Of the sample: the organisation of a "log in as" session.' }),
      operator: text('Robin Lane', { about: 'Of the sample: the operator of a "log in as" session. Empty: the banner names no operator.' }),
      end: select(['works', 'fails'], 'works', { about: 'Of the sample: how the call that ends the session ends. In "log in as" this is the signOut prop.' }),
      close: action('close', { about: 'Called after End of a "log in as" session. Default: closes the window.' }),
    },
    presets: {
      'no stop button': { canStop: false },
      'log in as': { session: 'log in as' },
      'log in as, no operator name': { session: 'log in as', operator: '' },
      'end fails': { end: 'fails' },
    },
  }),
  defineStory<unknown>({
    id: 'release-toast',
    group: 'Feedback',
    component: ReleaseToast,
    render: ReleaseToastStory,
    from: FROM,
    about:
      'A toast that stays while the server runs another release than the open page. It takes no props and compares the release of the server with the release in the bundle. A development bundle has no release, so there this story shows a copy of the toast. Reload does not reload the frame here.',
    controls: {
      newRelease: boolean(true, { about: 'Of the sample: the server runs another release.' }),
      onReload: action('onReload', { about: 'Of the sample: called on Reload in place of the page reload.' }),
    },
    presets: { 'same release': { newRelease: false } },
  }),
];
