import { action, defineStory, number, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { ConsoleApiError } from '../client.mts';
import { english } from '../i18n.mts';
import { LoadFailure, ReadFailure, type ReadFailureProps } from '../load-failure.tsx';
import { PendingModule } from '../pending.tsx';
import { NotFound } from '../shell.tsx';
import { LONG_TEXT, PageStage, PathLine } from './page-samples.mts';
import { StoryConsole } from './story-console.tsx';

const FROM = '@launchwrighthq/console/react';
const READ_AT = Date.UTC(2026, 11, 14, 9, 30);

/** The three forms of `staleAt`: absent, a time and null. */
const STALE = { absent: {}, 'a time': { staleAt: READ_AT }, null: { staleAt: null } } as const;

interface LoadFailureStoryProps {
  message: string;
  source: 'server' | 'network';
  status: number;
  path: string;
  staleAt: keyof typeof STALE;
  onRetry: () => void;
}

function LoadFailureStory({ message, source, status, path, staleAt, onRetry }: LoadFailureStoryProps): ReactNode {
  const error = source === 'server' ? new ConsoleApiError(status, `http.${status}`, message, {}, path) : new Error(message);
  return (
    <PageStage>
      <LoadFailure error={error} onRetry={onRetry} t={english} {...STALE[staleAt]} />
    </PageStage>
  );
}

function ReadFailureStory(props: ReadFailureProps): ReactNode {
  return (
    <PageStage>
      <ReadFailure {...props} />
    </PageStage>
  );
}

function PendingModuleStory(props: { module: string; path: string }): ReactNode {
  return (
    <StoryConsole>
      <PageStage>
        <PendingModule {...props} />
      </PageStage>
    </StoryConsole>
  );
}

function NotFoundStory({ at }: { at: string }): ReactNode {
  return (
    <StoryConsole key={at} at={at}>
      <PageStage>
        <NotFound />
        <PathLine />
      </PageStage>
    </StoryConsole>
  );
}

export const loadFailureStories: Story[] = [
  defineStory<unknown>({
    id: 'load-failure',
    group: 'Feedback',
    component: LoadFailure,
    render: LoadFailureStory,
    from: FROM,
    layout: 'fill',
    about: 'The alert of a table or a card whose read failed, with the answer of the server and Retry. Over rows of an earlier read it says how old they are.',
    controls: {
      message: text('The database is not ready.', { about: 'Of the sample: the message of the error prop.' }),
      source: select(['server', 'network'], 'server', { about: 'Of the sample: an error of the server has a status and a path, and a network error has none.' }),
      status: number(503, { min: 400, max: 599, about: 'Of the sample: the HTTP status of the server error.' }),
      path: text('/v1/console/users', { about: 'Of the sample: the path of the refused call.' }),
      staleAt: select(Object.keys(STALE), 'absent', { type: 'number | null', about: 'The time of the rows that stay on screen. Absent: no rows show. Null: rows show and their time is not known. This story uses one fixed time.' }),
      onRetry: action('onRetry', { about: 'Called on a press of Retry.' }),
    },
    presets: {
      'over older rows': { staleAt: 'a time' },
      'over rows of an unknown time': { staleAt: 'null' },
      'network error': { source: 'network', message: 'The server did not answer.' },
      'long message': { message: LONG_TEXT },
    },
  }),
  defineStory<unknown>({
    id: 'read-failure',
    group: 'Feedback',
    component: ReadFailure,
    render: ReadFailureStory,
    from: FROM,
    about: 'A failed read beside one field, in the place of the field error: one sentence and a Retry link.',
    controls: {
      message: text('The projects could not load.', { about: 'What could not load.' }),
      onRetry: action('onRetry', { about: 'Called on a press of Retry.' }),
    },
    presets: { 'long message': { message: 'The projects of the northern region could not load, so this list shows none of them.' } },
  }),
  defineStory<unknown>({
    id: 'pending-module',
    group: 'Feedback',
    component: PendingModule,
    render: PendingModuleStory,
    from: FROM,
    layout: 'fill',
    about: 'A notice in place of a page whose endpoint does not answer yet. It names the module and the endpoint, and it is no error.',
    controls: {
      module: text('billing', { about: 'The module that gives the data.' }),
      path: text('/v1/console/invoices', { about: 'The endpoint that does not answer.' }),
    },
    presets: { 'long path': { module: 'reports', path: '/v1/console/reports/monthly/regions/north/invoices' } },
  }),
  defineStory<unknown>({
    id: 'not-found',
    group: 'Feedback',
    component: NotFound,
    render: NotFoundStory,
    from: FROM,
    layout: 'fill',
    about: 'The page of a path that no console page answers, with a link to the first page. It takes no props.',
    controls: { at: text('/reports/12', { about: 'Of the sample: the current path. A click on the link changes it.' }) },
    presets: { 'record path': { at: '/invoices/2042' } },
  }),
];
