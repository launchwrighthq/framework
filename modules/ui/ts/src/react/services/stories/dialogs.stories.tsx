/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { action, boolean, defineStory, type Story, text } from '../../../stories/index.mts';
import { Button } from '../controls.tsx';
import { AlertDialog, ConfirmDialog } from '../dialogs.tsx';
import { useOverlay } from './panel.mts';

interface ConfirmStoryProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  phrase: string;
  onConfirm: () => void;
}

function ConfirmDialogStory(props: ConfirmStoryProps): ReactNode {
  const { open, show, close } = useOverlay(props);
  const confirm = (): void => {
    props.onConfirm();
    close();
  };
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open confirm dialog
      </Button>
      <ConfirmDialog {...props} open={open} onClose={close} onConfirm={confirm} />
    </>
  );
}

function AlertDialogStory(props: { open: boolean; onClose: () => void; title: string; description: string; okLabel: string }): ReactNode {
  const { open, show, close } = useOverlay(props);
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open alert dialog
      </Button>
      <AlertDialog {...props} open={open} onClose={close} />
    </>
  );
}

const OPEN = boolean(false, { about: 'Starts the dialog open. The trigger button opens it too.' });
const ON_CLOSE = action('onClose', { about: 'Called on Escape and on a click on the backdrop. The parent sets open to false.' });

export const dialogStories: Story[] = [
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
      onConfirm: action('onConfirm', { about: 'Called on Confirm. The parent closes the dialog.' }),
      onClose: ON_CLOSE,
    },
    presets: {
      open: { open: true },
      phrase: { open: true, phrase: 'website-redesign' },
      'not destructive': { open: true, danger: false, title: 'Publish the report', description: 'Every member can read it after this.', confirmLabel: 'Publish' },
    },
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
