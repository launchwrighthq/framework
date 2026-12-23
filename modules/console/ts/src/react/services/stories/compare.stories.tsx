import { boolean, defineStory, number, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { Compare, type CompareProps } from '../chart-compare.tsx';
import { ShareFigure, type ShareFigureProps } from '../chart-share-figure.tsx';
import { sentenceOf, withoutEmpty } from './chart-samples.mts';

function CompareStory({ sentence, ...props }: Omit<CompareProps, 'sentence'> & { sentence: string }): ReactNode {
  const words = sentenceOf(sentence);
  return <Compare {...props} {...(words === undefined ? {} : { sentence: words })} />;
}

function ShareFigureStory(props: ShareFigureProps): ReactNode {
  return <ShareFigure {...withoutEmpty(props)} />;
}

export const compareStories: Story[] = [
  defineStory<unknown>({
    id: 'compare',
    group: 'Charts',
    component: Compare,
    render: CompareStory,
    from: '@launchwrighthq/console/react',
    about: 'The signed change of a figure against the prior period, with a trend icon. The tooltip and the accessible name give the whole sentence. It draws nothing for a prior figure of 0 and for a change that rounds to 0.0%.',
    controls: {
      current: number(1240, { about: 'The figure of this period.' }),
      prior: number(1100, { about: 'The figure of the prior period.' }),
      sentence: text('{change} against the prior 7 days', {
        type: '(change: string) => string',
        about: 'The comparison in words. This story puts the change in place of {change}. An empty text gives the default sentence.',
      }),
      inverse: boolean(false, { about: 'A rise is bad news, for example refunds.' }),
      points: boolean(false, { about: 'Both figures are shares from 0 to 1, and the change is in percentage points.' }),
      bare: boolean(false, { about: 'The icon and the change only, with no button and no tooltip, for a host that is a button itself.' }),
    },
    presets: {
      fall: { current: 940, prior: 1100 },
      'a rise is bad': { current: 64, prior: 48, inverse: true },
      'percentage points': { current: 0.412, prior: 0.385, points: true },
      bare: { bare: true },
      'default sentence': { sentence: '' },
      'prior of 0': { current: 12, prior: 0 },
    },
  }),
  defineStory<unknown>({
    id: 'share-figure',
    group: 'Charts',
    component: ShareFigure,
    render: ShareFigureStory,
    from: '@launchwrighthq/console/react',
    about: 'A share beside a value. With a hint it is a button with a wavy underline, and its tooltip says what it is a share of.',
    controls: {
      share: text('33%', { about: 'The share as text.' }),
      hint: text('33% of Registered', { about: 'The share as a sentence: the tooltip and the accessible name. An empty text gives a plain share.' }),
    },
    presets: {
      plain: { hint: '' },
      'very small': { share: '<0.01%', hint: 'Less than 0.01% of Registered' },
      'long hint': { share: '8.4%', hint: '8.4% of the people who opened the page of the offer in the chosen range' },
    },
  }),
];
