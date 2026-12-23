import { Button, Input, Sheet } from '@launchwrighthq/ui/react';
import { usePanelState } from '@launchwrighthq/ui/react/stories';
import { action, boolean, defineStory, json, select, type Story, text } from '@launchwrighthq/ui/stories';
import { type ReactNode, useEffect, useState } from 'react';
import { z } from 'zod';
import { FormDialog, FormSheet, type FormSheetProps, SheetForm, SheetStep } from '../form-dialog.tsx';
import { Form, useZodForm, type ZodForm } from '../form.tsx';
import { StoryConsole } from './story-console.tsx';

const FROM = '@launchwrighthq/console/react';
const CLIENT = z.object({ name: z.string().min(2, 'Type a name of 2 characters or more.'), email: z.email('Type an email address.') });
const REMINDER = z.object({ days: z.string().regex(/^\d+$/, 'Type a whole number of days.') });
type Client = z.infer<typeof CLIENT>;
const SAVED: Client = { name: 'Ada Keller', email: 'ada.keller@example.com' };
const TAKEN = { email: ['Another client has this address.'] };
const FULL = 'The client list is full. Remove a client first.';

interface FormFacts {
  edited: boolean;
  fieldErrors: Record<string, string[]>;
}

/** The form of the sample client. It starts again when a fact of the panel changes. */
function useClientForm({ edited, fieldErrors }: FormFacts): ZodForm<Client> {
  const form = useZodForm(CLIENT, SAVED);
  const { reset, set, serverErrors } = form;
  useEffect(() => {
    reset(SAVED);
    if (edited) set('name', 'Ada Keller-Moser');
    serverErrors(fieldErrors);
  }, [edited, fieldErrors, reset, set, serverErrors]);
  return form;
}

function ClientFields({ form }: { form: ZodForm<Client> }): ReactNode {
  return (
    <>
      <Input label="Name" value={form.values.name} error={form.errors.name} onChange={(e) => form.set('name', e.target.value)} />
      <Input label="Email" type="email" value={form.values.email} error={form.errors.email} onChange={(e) => form.set('email', e.target.value)} />
    </>
  );
}

interface FormStoryProps extends FormFacts {
  submitLabel: string;
  busy: boolean;
  guard: boolean;
  closeGuard: boolean;
  submitWhenClean: boolean;
  actions: string;
  onSubmit: (parsed: Client) => void;
}

function FormStory({ edited, fieldErrors, actions, ...props }: FormStoryProps): ReactNode {
  const form = useClientForm({ edited, fieldErrors });
  return (
    <StoryConsole>
      <Form {...props} form={form} actions={actions === '' ? undefined : <span>{actions}</span>}>
        <ClientFields form={form} />
      </Form>
    </StoryConsole>
  );
}

interface OverlayStoryProps extends FormFacts {
  open: boolean;
  title: string;
  description: string;
  submitLabel: string;
  busy: boolean;
  error: string;
  closeGuard: boolean;
  size?: NonNullable<FormSheetProps<Client>['size']>;
  onSubmit: (parsed: Client) => void;
  onClose: () => void;
}

interface OverlayState {
  open: boolean;
  error: string | null;
  show: () => void;
  close: () => void;
}

/** The open state of the sample, and its refusal, which comes after the open. An overlay hides a refusal from before it opened. */
function useFormOverlay(props: Pick<OverlayStoryProps, 'open' | 'error' | 'onClose'>): OverlayState {
  const [open, setOpen] = usePanelState(props.open);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(open && props.error !== '' ? props.error : null), [open, props.error]);
  return {
    open,
    error,
    show: () => setOpen(true),
    close: () => {
      setOpen(false);
      props.onClose();
    },
  };
}

/** The story of a form overlay: a trigger, the overlay and the client form in it. */
function OverlaySample({ as: Overlay, trigger, ...props }: OverlayStoryProps & { as: typeof FormSheet; trigger: string }): ReactNode {
  const form = useClientForm(props);
  const { open, error, show, close } = useFormOverlay(props);
  return (
    <StoryConsole>
      <Button variant="secondary" onClick={show}>
        {trigger}
      </Button>
      <Overlay
        open={open}
        onClose={close}
        title={props.title}
        description={props.description}
        submitLabel={props.submitLabel}
        busy={props.busy}
        error={error}
        closeGuard={props.closeGuard}
        form={form}
        onSubmit={(parsed) => {
          props.onSubmit(parsed);
          if (error === null) close();
        }}
        {...(props.size === undefined ? {} : { size: props.size })}
      >
        <ClientFields form={form} />
      </Overlay>
    </StoryConsole>
  );
}

const FormDialogStory = (props: OverlayStoryProps): ReactNode => <OverlaySample {...props} as={FormDialog} trigger="Edit client" />;
const FormSheetStory = (props: OverlayStoryProps): ReactNode => <OverlaySample {...props} as={FormSheet} trigger="Add client" />;

const STEPS = { client: 'Step 1 of 2: the client', reminder: 'Step 2 of 2: the reminder', done: 'Both steps are complete.' } as const;
type Step = keyof typeof STEPS;

function SheetFormStory(props: Omit<OverlayStoryProps, 'title' | 'description' | 'size'> & { step: Step }): ReactNode {
  const client = useClientForm(props);
  const reminder = useZodForm(REMINDER, { days: '7' });
  const { open, error, show, close } = useFormOverlay(props);
  const [step, setStep] = usePanelState<Step>(props.step);
  const shared = { busy: props.busy, error, closeGuard: props.closeGuard };
  return (
    <StoryConsole>
      <Button variant="secondary" onClick={show}>
        Add client
      </Button>
      <Sheet open={open} onClose={close} title="Add client" description={STEPS[step]} size="xl">
        <SheetStep step={step}>
          {step === 'client' ? (
            <SheetForm
              {...shared}
              form={client}
              submitLabel={props.submitLabel}
              onSubmit={(parsed) => {
                props.onSubmit(parsed);
                setStep('reminder');
              }}
            >
              <ClientFields form={client} />
            </SheetForm>
          ) : step === 'reminder' ? (
            <SheetForm {...shared} form={reminder} submitLabel="Finish" onSubmit={() => setStep('done')}>
              <Input
                label="First reminder, in days"
                inputMode="numeric"
                value={reminder.values.days}
                error={reminder.errors.days}
                onChange={(e) => reminder.set('days', e.target.value)}
              />
            </SheetForm>
          ) : (
            <p>The client is in the list.</p>
          )}
        </SheetStep>
      </Sheet>
    </StoryConsole>
  );
}

const FACTS = {
  edited: boolean(false, { sample: true, about: 'a changed name, so the form is dirty.' }),
  fieldErrors: json({}, {
    type: 'Record<string, string[]>',
    sample: true, about: 'what serverErrors of the form gets after a refused write. The key _ is the error of the whole form.',
  }),
  onSubmit: action('onSubmit', { about: 'Called with the parsed values when the schema accepts them.' }),
};

const SUBMIT = {
  submitLabel: text('Save', { about: 'The label of the submit button. Default "Save".' }),
  busy: boolean(false, { about: 'The write runs: the submit button shows a spinner.' }),
};

const OVERLAY = {
  open: boolean(false, { about: 'Shows the overlay. The trigger button of the sample opens it too.' }),
  ...SUBMIT,
  error: text('', { type: 'ReactNode | null', about: 'The refusal of the last submit, above the fields. An overlay hides a refusal from before it opened.' }),
  closeGuard: boolean(true, { about: 'Asks before the overlay closes while the form is dirty.' }),
  onClose: action('onClose', { about: 'Called when the overlay closes. The parent sets open to false.' }),
  ...FACTS,
};

const OVERLAY_PRESETS = {
  open: { open: true },
  'unsaved changes': { open: true, edited: true },
  'field error': { open: true, edited: true, fieldErrors: TAKEN },
  refused: { open: true, edited: true, error: FULL },
  busy: { open: true, edited: true, busy: true },
};

export const formStories: Story[] = [
  defineStory<unknown>({
    id: 'form',
    group: 'Inputs',
    component: Form,
    render: FormStory,
    from: FROM,
    layout: 'fill',
    about:
      'A form over one zod schema, which useZodForm holds. The first error of a field shows under it, and so does the field error of a refused write. A dirty form asks before the operator leaves the page.',
    controls: {
      ...SUBMIT,
      submitWhenClean: boolean(true, { about: 'False turns the submit button off while the form is clean.' }),
      guard: boolean(true, { about: 'Asks before the page changes while the form is dirty.' }),
      closeGuard: boolean(true, { about: 'Asks before a Dialog or a Sheet around the form closes while the form is dirty.' }),
      actions: text('', { type: 'ReactNode', about: 'More content of the actions row, before the submit button.' }),
      ...FACTS,
    },
    presets: {
      'nothing to save': { submitWhenClean: false },
      'unsaved changes': { edited: true, submitWhenClean: false, actions: 'Unsaved changes' },
      'field error': { edited: true, fieldErrors: TAKEN },
      'form error': { edited: true, fieldErrors: { _: [FULL] } },
      busy: { edited: true, busy: true },
    },
  }),
  defineStory<unknown>({
    id: 'form-dialog',
    group: 'Overlays',
    component: FormDialog,
    render: FormDialogStory,
    from: FROM,
    about: 'A short edit in a modal dialog. Cancel, Escape, the close button and the scrim close it, and ask first while the form is dirty. A create flow uses a FormSheet.',
    controls: {
      title: text('Edit client', { about: 'The heading that labels the dialog.' }),
      description: text('The new name shows on the next invoice.', { about: 'A line under the heading.' }),
      ...OVERLAY,
    },
    presets: OVERLAY_PRESETS,
  }),
  defineStory<unknown>({
    id: 'form-sheet',
    group: 'Overlays',
    component: FormSheet,
    render: FormSheetStory,
    from: FROM,
    about: 'A create form in a sheet on the right edge. Cancel and the submit button stand at the bottom edge. It asks before it closes while the form is dirty.',
    controls: {
      title: text('Add client', { about: 'The heading that labels the sheet.' }),
      description: text('You can send an invoice at once.', { about: 'A line under the heading.' }),
      size: select(['sm', 'md', 'lg', 'xl', '2xl', '3xl'], 'xl', { type: 'SheetSize', about: 'The width: 384, 448, 512, 576, 672 or 768 px.' }),
      ...OVERLAY,
    },
    presets: { ...OVERLAY_PRESETS, wide: { open: true, size: '3xl' } },
  }),
  defineStory<unknown>({
    id: 'sheet-form',
    group: 'Overlays',
    component: SheetForm,
    parts: [SheetStep],
    render: SheetFormStory,
    from: FROM,
    about: 'The form of one step in an open Sheet, for a flow with several steps. The SheetStep around it moves the focus to the first control of a new step.',
    controls: {
      step: select(['client', 'reminder', 'done'], 'client', { type: 'string | number', sample: true, about: 'the step of the SheetStep. A new value moves the focus.' }),
      ...OVERLAY,
      open: boolean(false, { sample: true, about: 'opens the Sheet around the form.' }),
      submitLabel: text('Next', { about: 'The label of the submit button. Default "Save".' }),
      onClose: action('onClose', { sample: true, about: 'called when the Sheet closes.' }),
    },
    presets: { ...OVERLAY_PRESETS, 'second step': { open: true, step: 'reminder' }, 'last step': { open: true, step: 'done' } },
  }),
];
