/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { action, boolean, defineStory, number, type Story, text } from '../../../stories/index.mts';
import { DIALOG_CONTROLS, type DialogStoryProps } from '../../../stories/services/sample-controls.mts';
import { Button } from '../button.tsx';
import { ReasonDialog } from '../reason.tsx';
import { useOverlay } from './panel.mts';

interface ReasonStoryProps extends Omit<DialogStoryProps, 'children'> {
  reasonLabel: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  minLength: number;
  maxLength: number;
  onConfirm: (reason: string) => void;
}

function ReasonDialogStory(props: ReasonStoryProps): ReactNode {
  const { open, show, close } = useOverlay(props);
  const confirm = (reason: string): void => {
    props.onConfirm(reason);
    close();
  };
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open reason dialog
      </Button>
      <ReasonDialog {...props} open={open} onClose={close} onConfirm={confirm} />
    </>
  );
}

export const reasonStories: Story[] = [
  defineStory<unknown>({
    id: 'reason-dialog',
    group: 'Overlays',
    component: ReasonDialog,
    render: ReasonDialogStory,
    about: 'A dialog that asks for the reason of an audited write. The confirm button waits for a reason of the minimum length.',
    controls: {
      open: DIALOG_CONTROLS.open,
      title: text('Refund the order', { about: 'The heading of the dialog.' }),
      description: text('The audit log keeps the reason.', { about: 'A line under the heading.' }),
      reasonLabel: text('Reason', { about: 'The label of the reason field.' }),
      confirmLabel: text('Refund', { about: 'The label of the confirm button.' }),
      cancelLabel: text('Cancel', { about: 'The label of the cancel button.' }),
      danger: boolean(false, { about: 'A destructive action: the confirm button is red.' }),
      minLength: number(10, { min: 1, max: 200, about: 'The fewest characters after trim.' }),
      maxLength: number(500, { min: 1, max: 5000, about: 'The most characters of the reason.' }),
      onConfirm: action('onConfirm', { about: 'Called with the trimmed reason.' }),
      onClose: DIALOG_CONTROLS.onClose,
    },
    presets: { open: { open: true }, danger: { open: true, danger: true, title: 'Delete the customer', confirmLabel: 'Delete' } },
  }),
];
