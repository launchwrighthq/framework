/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import Lock from 'lucide-solid/icons/lock';
import { defineStory, type Story, text } from '../../../stories/index.mts';
import { Button } from '../button.tsx';
import { Guarded } from '../guarded.tsx';

function GuardedStory(props: { reason: string; children: string }): JSX.Element {
  return (
    <Guarded reason={props.reason}>
      <Button disabled={props.reason !== ''} icon={props.reason === '' ? undefined : <Lock />}>
        {props.children}
      </Button>
    </Guarded>
  );
}

export const guardedStories: Story[] = [
  defineStory<unknown>({
    id: 'guarded',
    group: 'Overlays',
    component: Guarded,
    render: GuardedStory,
    about: 'A control that says in a tooltip why it is off. Hover it, tap it or move the focus to it. Without a reason it draws only the control.',
    controls: {
      reason: text('Ask an owner for the payouts.write permission.', { about: 'Why the control is off. Empty: the control is on.' }),
      children: text('Send payout', { type: 'JSX.Element', about: 'The control. This story shows the text in a button.' }),
    },
    presets: { allowed: { reason: '' } },
  }),
];
