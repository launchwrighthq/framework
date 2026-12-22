/** @jsxImportSource solid-js */
import { For, type JSX, Show } from 'solid-js';
import { boolean, defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { DIALOG_CONTROLS, LONG, type DialogStoryProps } from '../../../stories/services/sample-controls.mts';
import { Button } from '../button.tsx';
import { Dialog, DialogBody, DialogFooter, DialogHeader, type DialogSize } from '../dialog.tsx';
import { Input } from '../text-input.tsx';
import { overlay } from './panel.mts';

interface DialogSampleProps extends DialogStoryProps {
  size: DialogSize;
  role: 'dialog' | 'alertdialog';
  closeButton: boolean;
  closeLabel: string;
  fields: number;
  search: boolean;
}

function DialogStory(props: DialogSampleProps): JSX.Element {
  const { open, show, close } = overlay(props);
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open dialog
      </Button>
      <Dialog
        open={open()}
        onClose={close}
        title={props.title}
        description={props.description}
        size={props.size}
        role={props.role}
        closeButton={props.closeButton}
        closeLabel={props.closeLabel}
      >
        <Show when={props.search}>
          <DialogHeader>
            <Input label="Search" type="search" />
          </DialogHeader>
        </Show>
        <DialogBody>
          <p>{props.children}</p>
          <For each={Array.from({ length: props.fields }, (_, at) => at + 1)}>{(at) => <Input label={`Field ${at}`} />}</For>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button onClick={close}>Create project</Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

export const dialogStories: Story[] = [
  defineStory<unknown>({
    id: 'dialog',
    group: 'Overlays',
    component: Dialog,
    parts: [DialogHeader, DialogBody, DialogFooter],
    render: DialogStory,
    about:
      'A modal dialog. The focus moves to the first field on open and stays inside, Escape closes it, and the focus goes back to the trigger. The title and the DialogFooter stay in place while the body scrolls.',
    controls: {
      ...DIALOG_CONTROLS,
      title: text('New project', { about: 'The heading that labels the dialog.' }),
      description: text('The name shows on every invoice of the project.', { about: 'A line under the heading. It describes the dialog.' }),
      children: text('A project holds its invoices, its members and its budget.', { about: 'The first text of the body.', multiline: true }),
      size: select(['sm', 'md', 'lg', 'xl', '2xl'], 'lg', { type: 'DialogSize', about: 'The fixed width: 384, 448, 512, 576 or 672 px.' }),
      role: select(['dialog', 'alertdialog'], 'dialog', { about: 'Alertdialog interrupts to ask for an answer.' }),
      closeButton: boolean(true, { about: 'Shows the close button in the corner. An alertdialog has none by default.' }),
      closeLabel: text('Close', { about: 'The label of the close button.' }),
      fields: number(2, { min: 0, max: 12, about: 'Of the sample: the count of the fields in the DialogBody. Many fields make the body scroll.' }),
      search: boolean(false, { about: 'Of the sample: a search field in a DialogHeader, which stays under the title.' }),
    },
    presets: {
      open: { open: true },
      small: { open: true, size: 'sm', fields: 1 },
      wide: { open: true, size: '2xl' },
      scrolls: { open: true, fields: 12 },
      'sticky search': { open: true, fields: 12, search: true },
      'no description': { open: true, description: '' },
      'long text': { open: true, description: LONG },
    },
  }),
];
