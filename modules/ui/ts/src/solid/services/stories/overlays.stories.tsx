/** @jsxImportSource solid-js */
import { For, type JSX, Show } from 'solid-js';
import { createToastStore, type ToastTone } from '../../../services/toasts.mts';
import { action, boolean, defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { Button } from '../controls.tsx';
import { Dialog, InfoTooltip, OverflowText, Popover, ReasonDialog, Sheet, SheetActions, type SheetSide, type SheetSize, Toaster, type ToastPlacement, Tooltip } from '../overlays.tsx';
import { controlled, overlay } from './panel.mts';

const TONES: readonly ToastTone[] = ['neutral', 'info', 'success', 'warning', 'error'];

interface DialogStoryProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  children: string;
}

function DialogStory(props: DialogStoryProps & { role: 'dialog' | 'alertdialog' }): JSX.Element {
  const { open, show, close } = overlay(props);
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open dialog
      </Button>
      <Dialog open={open()} onClose={close} title={props.title} description={props.description} role={props.role}>
        <p>{props.children}</p>
        <Button onClick={close}>Done</Button>
      </Dialog>
    </>
  );
}

function SheetStory(props: DialogStoryProps & { side: SheetSide; size: SheetSize | ''; exclusive: boolean; closeLabel: string }): JSX.Element {
  const { open, show, close } = overlay(props);
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open sheet
      </Button>
      <Sheet open={open()} onClose={close} title={props.title} description={props.description} side={props.side} {...(props.size ? { size: props.size } : {})} exclusive={props.exclusive} closeLabel={props.closeLabel}>
        <p>{props.children}</p>
      </Sheet>
    </>
  );
}

function SheetActionsStory(props: DialogStoryProps & { note: string }): JSX.Element {
  const { open, show, close } = overlay(props);
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open sheet
      </Button>
      <Sheet open={open()} onClose={close} title={props.title} description={props.description}>
        <p style={{ 'white-space': 'pre-line' }}>{props.children}</p>
        <SheetActions>
          <Show when={props.note}>
            <span>{props.note}</span>
          </Show>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button onClick={close}>Save</Button>
        </SheetActions>
      </Sheet>
    </>
  );
}

function PopoverStory(props: { label: string; title: string; children: string; open: boolean; onOpenChange: (open: boolean) => void }): JSX.Element {
  const [open, change] = controlled(
    () => props.open,
    (next) => props.onOpenChange(next),
  );
  return (
    <Popover label={props.label} title={props.title} open={open()} onOpenChange={change}>
      <p>{props.children}</p>
    </Popover>
  );
}

function TooltipStory(props: { content: string; children: string }): JSX.Element {
  return (
    <Tooltip content={props.content}>
      {(trigger) => (
        <button type="button" class="lw-button lw-button--secondary lw-button--sm" {...trigger}>
          {props.children}
        </button>
      )}
    </Tooltip>
  );
}

function OverflowTextStory(props: { text: string; width: number }): JSX.Element {
  return (
    <div style={{ width: `${props.width}px` }}>
      <OverflowText text={props.text} />
    </div>
  );
}

interface ReasonStoryProps extends Omit<DialogStoryProps, 'children'> {
  reasonLabel: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  minLength: number;
  maxLength: number;
  onConfirm: (reason: string) => void;
}

function ReasonDialogStory(props: ReasonStoryProps): JSX.Element {
  const { open, show, close } = overlay(props);
  const confirm = (reason: string): void => {
    props.onConfirm(reason);
    close();
  };
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open reason dialog
      </Button>
      <ReasonDialog {...props} open={open()} onClose={close} onConfirm={confirm} />
    </>
  );
}

function ToasterStory(props: { message: string; placement: ToastPlacement; label: string; dismissLabel: string }): JSX.Element {
  const store = createToastStore();
  return (
    <div style={{ display: 'flex', 'flex-wrap': 'wrap', 'justify-content': 'center', gap: '8px' }}>
      <For each={TONES}>
        {(tone) => (
          <Button variant="secondary" size="sm" onClick={() => store.push({ message: props.message, tone })}>
            Push {tone}
          </Button>
        )}
      </For>
      <Toaster store={store} placement={props.placement} label={props.label} dismissLabel={props.dismissLabel} />
    </div>
  );
}

const DIALOG_CONTROLS = {
  open: boolean(false, { about: 'Starts the overlay open. The trigger button opens it too.' }),
  title: text('Rename project', { about: 'The heading that labels the overlay.' }),
  description: text('The new name shows on every invoice of the project.', { about: 'A line under the heading. It describes the overlay.' }),
  children: text('Type the new name and save.', { about: 'The body of the overlay.', multiline: true }),
  onClose: action('onClose', { about: 'Called on Escape and on a click on the backdrop. The parent sets open to false.' }),
};

const LONG = 'The new name shows on every invoice, every reminder and every export of the project. Members see it at once, and old links keep working.';

const SHEET_SIZES = Object.fromEntries((['sm', 'md', 'lg', 'xl', '2xl', '3xl'] as const).map((size) => [`size ${size}`, { open: true, size }]));

export const overlayStories: Story[] = [
  defineStory<unknown>({
    id: 'dialog',
    group: 'Overlays',
    component: Dialog,
    render: DialogStory,
    about: 'A modal dialog. The focus moves in on open and stays inside, Escape closes it, and the focus goes back to the trigger.',
    controls: { ...DIALOG_CONTROLS, role: select(['dialog', 'alertdialog'], 'dialog', { about: 'Alertdialog interrupts to ask for an answer.' }) },
    presets: { open: { open: true }, 'no description': { open: true, description: '' }, 'long text': { open: true, description: LONG } },
  }),
  defineStory<unknown>({
    id: 'sheet',
    group: 'Overlays',
    component: Sheet,
    render: SheetStory,
    about: 'A modal panel on one edge of the screen, with a scrim and a close button. It has the keyboard rules of a dialog.',
    controls: {
      ...DIALOG_CONTROLS,
      title: text('Invoice details', { about: 'The heading that labels the sheet.' }),
      side: select(['right', 'left', 'bottom'], 'right', { type: 'SheetSide', about: 'The edge the sheet comes from.' }),
      size: select(['', 'sm', 'md', 'lg', 'xl', '2xl', '3xl'], '', { type: 'SheetSize', about: 'The width of a left or right sheet, 384 to 768 px. Empty keeps 480 px.' }),
      exclusive: boolean(false, { about: 'Closes every other open overlay before the sheet opens.' }),
      closeLabel: text('Close', { about: 'The label of the close button.' }),
    },
    presets: { open: { open: true }, bottom: { open: true, side: 'bottom' }, left: { open: true, side: 'left' }, ...SHEET_SIZES },
  }),
  defineStory<unknown>({
    id: 'sheet-actions',
    group: 'Overlays',
    component: SheetActions,
    render: SheetActionsStory,
    about: 'The bottom row of a sheet. It stays at the bottom edge while the body scrolls.',
    controls: {
      ...DIALOG_CONTROLS,
      note: text('', { about: 'A leading text at the left end of the row.' }),
    },
    presets: { open: { open: true }, 'with note': { open: true, note: 'Unsaved changes' }, 'long body': { open: true, children: Array.from({ length: 40 }, () => LONG).join('\n\n') } },
  }),
  defineStory<unknown>({
    id: 'popover',
    group: 'Overlays',
    component: Popover,
    render: PopoverStory,
    about: 'A panel under a trigger button that does not block the page. A click outside or Escape closes it.',
    controls: {
      label: text('Filters', { about: 'The text of the trigger button.' }),
      title: text('Filters', { about: 'The name of the panel for assistive technology.' }),
      children: text('Show only the invoices of this month.', { about: 'The panel content.', multiline: true }),
      open: boolean(false, { about: 'The state when the parent owns it.' }),
      onOpenChange: action('onOpenChange', { about: 'Called with the new state.' }),
    },
    presets: { open: { open: true } },
  }),
  defineStory<unknown>({
    id: 'tooltip',
    group: 'Overlays',
    component: Tooltip,
    render: TooltipStory,
    about: 'A short text that describes its trigger. It shows on hover and on focus, and Escape hides it.',
    controls: {
      content: text('Archived projects stay readable.', { about: 'The text of the tooltip.' }),
      children: text('Archive', { about: 'The trigger text in this story.' }),
    },
    presets: { 'long text': { content: LONG } },
  }),
  defineStory({
    id: 'info-tooltip',
    group: 'Overlays',
    component: InfoTooltip,
    about: 'A small "i" button that explains a label in a tooltip.',
    controls: {
      text: text('Revenue counts paid invoices only.', { about: 'The explanation. It is the tooltip and the description of the button.' }),
      label: text('More information', { about: 'The accessible name of the button.' }),
    },
    presets: { 'long text': { text: LONG } },
  }),
  defineStory<unknown>({
    id: 'overflow-text',
    group: 'Overlays',
    component: OverflowText,
    render: OverflowTextStory,
    about: 'One line of text that ends with an ellipsis when it is cut. Only cut text shows the full text in a tooltip.',
    controls: {
      text: text('Website redesign for the spring campaign, second round', { about: 'The text of the line.' }),
      width: number(200, { min: 60, max: 600, step: 10, about: 'The width of the box around the line in this story, in pixels.' }),
    },
    presets: { 'short text': { text: 'Invoice 42' }, wide: { width: 600 } },
  }),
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
  defineStory<unknown>({
    id: 'toaster',
    group: 'Overlays',
    component: Toaster,
    render: ToasterStory,
    about: 'The region that shows toasts from a toast store. An error or a warning toast is an alert, another toast is a polite status.',
    controls: {
      message: text('Changes saved', { about: 'The text of the toasts that the buttons of this story push.' }),
      placement: select(['bottom-end', 'bottom', 'top', 'top-end'], 'bottom-end', { type: 'ToastPlacement', about: 'Where the region sits while no modal overlay is open.' }),
      label: text('Notifications', { about: 'The name of the region for assistive technology.' }),
      dismissLabel: text('Dismiss', { about: 'The label of each dismiss button.' }),
    },
    presets: { top: { placement: 'top' }, 'long text': { message: LONG } },
  }),
];
