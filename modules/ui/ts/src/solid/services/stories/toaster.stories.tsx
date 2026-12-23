/** @jsxImportSource solid-js */
import { For, type JSX } from 'solid-js';
import { systemClock } from '@launchwrighthq/kernel/clock';
import { createToastStore, type ToastInput, type ToastStore, type ToastTone } from '../../../services/toasts.mts';
import { defineStory, select, type Story, text } from '../../../stories/index.mts';
import { LONG } from '../../../stories/services/sample-controls.mts';
import { Button } from '../button.tsx';
import { Toaster, type ToastPlacement } from '../toaster.tsx';

const TONES: readonly ToastTone[] = ['neutral', 'info', 'success', 'warning', 'error'];
const WORK_MS = 1500;

interface ToasterStoryProps {
  message: string;
  detail: string;
  action: string;
  placement: ToastPlacement;
  label: string;
  dismissLabel: string;
}

/** What every toast of the story shows, from the controls. */
function content(props: ToasterStoryProps): Pick<ToastInput, 'message' | 'detail' | 'action'> {
  return {
    message: props.message,
    ...(props.detail ? { detail: props.detail } : {}),
    ...(props.action ? { action: { label: props.action, onClick: () => undefined } } : {}),
  };
}

/** One toast that loads, then ends as `fails` says. */
function runWork(store: ToastStore, fails: boolean): void {
  const work = systemClock.sleep(WORK_MS).then(() => {
    if (fails) throw new Error('No answer');
    return 240;
  });
  void store.promise(work, {
    loading: 'Exporting 240 rows',
    success: (rows) => ({ message: 'Export ready', detail: `${rows} rows` }),
    error: { message: 'Export failed', detail: 'The server did not answer.', action: { label: 'Retry', onClick: () => runWork(store, false) } },
  });
}

function ToasterStory(props: ToasterStoryProps): JSX.Element {
  const store = createToastStore();
  return (
    <div style={{ display: 'flex', 'flex-wrap': 'wrap', 'justify-content': 'center', gap: '8px' }}>
      <For each={TONES}>
        {(tone) => (
          <Button variant="secondary" size="sm" onClick={() => store.push({ ...content(props), tone })}>
            Push {tone}
          </Button>
        )}
      </For>
      <Button variant="secondary" size="sm" onClick={() => store.push({ ...content(props), tone: 'info', key: 'story.condition', persistent: true })}>
        Push persistent
      </Button>
      <Button variant="secondary" size="sm" onClick={() => runWork(store, false)}>
        Run work
      </Button>
      <Button variant="secondary" size="sm" onClick={() => runWork(store, true)}>
        Run failing work
      </Button>
      <Toaster store={store} placement={props.placement} label={props.label} dismissLabel={props.dismissLabel} />
    </div>
  );
}

export const toasterStories: Story[] = [
  defineStory<unknown>({
    id: 'toaster',
    group: 'Overlays',
    component: Toaster,
    render: ToasterStory,
    about: 'The region that shows toasts from a toast store. An error or a warning toast is an alert, another toast is a polite status. The timers wait while the pointer or the focus is in the region.',
    controls: {
      message: text('Changes saved', { sample: true, about: 'the text of the toasts that the buttons of this story push.' }),
      detail: text('', { sample: true, about: 'the second line of the toasts.' }),
      action: text('', { sample: true, about: 'the label of the action button of the toasts.' }),
      placement: select(['bottom-end', 'bottom', 'top', 'top-end'], 'bottom-end', { type: 'ToastPlacement', about: 'Where the region sits while no modal overlay is open.' }),
      label: text('Notifications', { about: 'The name of the region for assistive technology.' }),
      dismissLabel: text('Dismiss', { about: 'The label of each dismiss button.' }),
    },
    presets: {
      action: { message: 'Widget removed', action: 'Undo' },
      detail: { message: 'Payment failed', detail: 'The bank declined the card.', action: 'Retry' },
      top: { placement: 'top' },
      'long text': { message: LONG },
    },
  }),
];
