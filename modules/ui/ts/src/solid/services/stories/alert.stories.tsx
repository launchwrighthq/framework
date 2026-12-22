/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import Megaphone from 'lucide-solid/icons/megaphone';
import { boolean, defineStory, select, type Story, text } from '../../../stories/index.mts';
import { STATUS_TONES } from '../../../stories/services/sample-controls.mts';
import { Alert, type AlertTone } from '../alert.tsx';
import { actionButton } from './action-button.tsx';

function AlertStory(props: { tone: AlertTone; icon: boolean; title: string; children: string; action: string }): JSX.Element {
  return (
    <Alert tone={props.tone} {...(props.icon ? { icon: <Megaphone /> } : {})} title={props.title} action={actionButton(props.action)}>
      {props.children}
    </Alert>
  );
}

export const alertStories: Story[] = [
  defineStory<unknown>({
    id: 'alert',
    layout: 'fill',
    group: 'Content',
    component: Alert,
    render: AlertStory,
    about: 'A banner in the page flow. An error, a warning or a critical banner is an alert, another banner is a polite status.',
    controls: {
      tone: select([...STATUS_TONES, 'critical'], 'info', { type: 'AlertTone', about: 'The colour and the role of the banner.' }),
      icon: boolean(false, { type: 'JSX.Element', about: 'An icon in place of the icon of the tone. This story shows a megaphone.' }),
      title: text('Planned maintenance', { about: 'The first line of the banner.' }),
      children: text('The service is read only on Sunday from 02:00 to 04:00 UTC.', { about: 'The body of the banner.', multiline: true }),
      action: text('', { type: 'JSX.Element', about: 'A control on the right. This story shows the text in a button.' }),
    },
    presets: {
      critical: { tone: 'critical', title: 'Payments are off.', children: 'The provider refuses every charge since 09:41 UTC. No order can close.', action: 'Open the incident' },
      icon: { tone: 'neutral', icon: true, title: 'New report', children: 'The weekly report is in your inbox.' },
      error: { tone: 'error', title: 'Payment failed', children: 'The bank declined the card.', action: 'Retry' },
      warning: { tone: 'warning', title: 'Plan limit near', children: 'You used 90% of the storage of the plan.' },
      success: { tone: 'success', title: 'Import done', children: '240 contacts are in the list.' },
    },
  }),
];
