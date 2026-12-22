/** @jsxImportSource solid-js */
import { createSignal, type JSX } from 'solid-js';
import { action, boolean, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import { Button } from '../button.tsx';
import { ConfirmProvider, useConfirm } from '../confirm-provider.tsx';
import { AlertDialog, ConfirmDialog, type ConfirmRow } from '../confirm.tsx';
import type { DialogSize } from '../dialog.tsx';
import { overlay } from './panel.mts';

interface ConfirmStoryProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  phrase: string;
  list: ConfirmRow[];
  size: DialogSize;
  onConfirm: () => void;
}

function ConfirmDialogStory(props: ConfirmStoryProps): JSX.Element {
  const { open, show, close } = overlay(props);
  const confirm = (): void => {
    props.onConfirm();
    close();
  };
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open confirm dialog
      </Button>
      <ConfirmDialog {...props} open={open()} onClose={close} onConfirm={confirm} />
    </>
  );
}

function AlertDialogStory(props: { open: boolean; onClose: () => void; title: string; description: string; okLabel: string }): JSX.Element {
  const { open, show, close } = overlay(props);
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open alert dialog
      </Button>
      <AlertDialog {...props} open={open()} onClose={close} />
    </>
  );
}

interface AskProps {
  title: string;
  body: string;
  list: ConfirmRow[];
  confirmLabel: string;
  danger: boolean;
  okLabel: string;
  cancelLabel: string;
}

function Asker(props: AskProps): JSX.Element {
  const confirm = useConfirm();
  const [answer, setAnswer] = createSignal('none');
  const ask = async (): Promise<void> => {
    const yes = await confirm({ title: props.title, body: props.body, list: props.list, confirmLabel: props.confirmLabel || undefined, danger: props.danger });
    setAnswer(String(yes));
  };
  return (
    <>
      <Button variant="secondary" onClick={() => void ask()}>
        Delete invoices
      </Button>
      <output>Last answer: {answer()}</output>
    </>
  );
}

function ConfirmProviderStory(props: AskProps): JSX.Element {
  return (
    <ConfirmProvider okLabel={props.okLabel} cancelLabel={props.cancelLabel}>
      <Asker {...props} />
    </ConfirmProvider>
  );
}

const ROWS: ConfirmRow[] = [
  { name: 'INV-2026-0042', item: 'Northwind Studio' },
  { name: 'INV-2026-0043', item: 'Blue Harbor Ltd' },
  { name: 'INV-2026-0047', item: 'Atelier Morel and Partners of Lyon' },
  { name: 'INV-2026-0051', item: 'Kato Design' },
  { name: 'INV-2026-0052', item: 'Fjord Labs' },
];

const OPEN = boolean(false, { about: 'Starts the dialog open. The trigger button opens it too.' });

const ON_CLOSE = action('onClose', { about: 'Called on Escape and on a click on the backdrop. The parent sets open to false.' });

export const confirmStories: Story[] = [
  defineStory<unknown>({
    id: 'confirm-dialog',
    group: 'Overlays',
    component: ConfirmDialog,
    render: ConfirmDialogStory,
    about: 'A dialog that asks to confirm one action. Cancel comes first, so the focus starts on it. A phrase makes the user type a text before the confirm button works.',
    controls: {
      open: OPEN,
      title: text('Delete the project', { about: 'The heading of the dialog.' }),
      description: text('This removes the project and its 12 invoices. You cannot undo it.', { about: 'A line under the heading.' }),
      confirmLabel: text('Delete', { about: 'The label of the confirm button.' }),
      cancelLabel: text('Cancel', { about: 'The label of the cancel button.' }),
      danger: boolean(true, { about: 'A destructive action: the confirm button is red.' }),
      phrase: text('', { about: 'The confirm button stays off until the user types this text. Empty asks for none.' }),
      list: json([], { type: 'ConfirmRow[]', about: 'The rows the action touches: a name and an item beside it.' }),
      size: select(['sm', 'md', 'lg', 'xl', '2xl'], 'md', { type: 'DialogSize', about: 'The width of the dialog.' }),
      onConfirm: action('onConfirm', { about: 'Called on Confirm. The parent closes the dialog.' }),
      onClose: ON_CLOSE,
    },
    presets: {
      open: { open: true },
      phrase: { open: true, phrase: 'website-redesign' },
      list: { open: true, title: 'Delete 12 invoices?', description: 'The clients can no longer open them. You cannot undo this.', confirmLabel: 'Delete 12 invoices', list: ROWS },
      'not destructive': { open: true, danger: false, title: 'Publish the report', description: 'Every member can read it after this.', confirmLabel: 'Publish' },
    },
  }),
  defineStory<unknown>({
    id: 'confirm-provider',
    group: 'Overlays',
    component: ConfirmProvider,
    render: ConfirmProviderStory,
    about: 'Gives the tree under it one confirm dialog as a promise. The call of useConfirm answers true on the confirm button, and false on Cancel and on Escape.',
    controls: {
      title: text('Delete 5 invoices?', { about: 'Of the request: the heading of the dialog.' }),
      body: text('The clients can no longer open them. You cannot undo this.', { about: 'Of the request: what the action does.' }),
      list: json(ROWS, { type: 'ConfirmRow[]', about: 'Of the request: the rows the action touches.' }),
      confirmLabel: text('Delete 5 invoices', { about: 'Of the request: the label of the confirm button. Empty takes okLabel.' }),
      danger: boolean(true, { about: 'Of the request: the confirm button is red.' }),
      okLabel: text('Confirm', { about: 'The confirm label of a request that names none.' }),
      cancelLabel: text('Cancel', { about: 'The cancel label of a request that names none.' }),
    },
    presets: { 'default label': { list: [], confirmLabel: '', danger: false, title: 'Archive the report?', body: 'Members can restore it for 30 days.' } },
  }),
  defineStory<unknown>({
    id: 'alert-dialog',
    group: 'Overlays',
    component: AlertDialog,
    render: AlertDialogStory,
    about: 'A dialog that tells one fact and has one button.',
    controls: {
      open: OPEN,
      title: text('Export ready', { about: 'The heading of the dialog.' }),
      description: text('The file holds 1,240 orders from the last quarter.', { about: 'A line under the heading.' }),
      okLabel: text('OK', { about: 'The label of the one button.' }),
      onClose: ON_CLOSE,
    },
    presets: { open: { open: true }, 'long text': { open: true, description: 'The file holds 1,240 orders from the last quarter. Download it from the exports page within 7 days, after that the link expires.' } },
  }),
];
