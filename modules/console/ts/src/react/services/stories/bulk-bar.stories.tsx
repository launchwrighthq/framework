import { Button } from '@launchwrighthq/ui/react';
import { action, boolean, defineStory, json, number, select, type Story } from '@launchwrighthq/ui/stories';
import { type ReactNode, useEffect } from 'react';
import { type BulkAction, BulkBar } from '../bulk-bar.tsx';
import { ConsoleApiError } from '../client.mts';
import { useConsole } from '../context.tsx';
import { useRowSelection } from '../grid-selection.tsx';
import { type Invoice, INVOICES } from './grid-samples.mts';
import { StoryConsole } from './story-console.tsx';

type ActionEntry = Pick<BulkAction<Invoice>, 'id' | 'label' | 'icon' | 'danger'>;

const ACTIONS: ActionEntry[] = [
  { id: 'send', label: 'Send', icon: 'send' },
  { id: 'download', label: 'Download', icon: 'download' },
  { id: 'delete', label: 'Delete', icon: 'trash-2', danger: true },
];

interface BulkBarStoryProps {
  actions: ActionEntry[];
  selected: number;
  asks: boolean;
  outcome: 'done' | 'failed' | 'running';
  onDone: () => void;
}

const keyOf = (row: Invoice): string => row.id;

async function runSample(outcome: BulkBarStoryProps['outcome']): Promise<void> {
  if (outcome === 'failed') throw new ConsoleApiError(409, 'billing.locked', 'One of the invoices is locked.');
  if (outcome === 'running') await new Promise<never>(() => undefined);
}

function SampleBar({ actions, selected, asks, outcome, onDone }: BulkBarStoryProps): ReactNode {
  const ctx = useConsole();
  const selection = useRowSelection(keyOf, 'story');
  const selectRows = (): void => {
    selection.clear();
    selection.setAll(INVOICES.slice(0, selected), true);
  };
  useEffect(selectRows, [selected]);
  const runnable = actions.map(
    (entry): BulkAction<Invoice> => ({
      ...entry,
      run: () => runSample(outcome),
      ...(asks
        ? {
            confirm: (rows: readonly Invoice[]) => ({
              title: `${entry.label} the selected invoices?`,
              body: `The action runs for ${rows.length} of them.`,
              confirmLabel: entry.label,
              danger: entry.danger === true,
            }),
          }
        : {}),
    }),
  );
  return (
    <>
      <BulkBar actions={runnable} selection={selection} ctx={ctx} onDone={onDone} />
      {selection.count > 0 ? null : (
        <Button size="sm" variant="secondary" disabled={selected === 0} onClick={selectRows}>
          Select rows
        </Button>
      )}
    </>
  );
}

function BulkBarStory(props: BulkBarStoryProps): ReactNode {
  return (
    <StoryConsole key={props.outcome}>
      <div>
        <SampleBar {...props} />
      </div>
    </StoryConsole>
  );
}

export const bulkBarStories: Story[] = [
  defineStory<unknown>({
    id: 'bulk-bar',
    group: 'Grid',
    component: BulkBar,
    render: BulkBarStory,
    from: '@launchwrighthq/console/react',
    layout: 'fill',
    about:
      'The actions on the selected rows. A DataGrid with bulkActions draws it in its footer. An action runs once with every selected row. A success clears the selection and shows a toast, and a failure keeps the rows and shows its message.',
    controls: {
      actions: json(ACTIONS, { type: 'BulkAction<R>[]', about: 'The buttons: id, label, icon, danger, permission, confirm and run. The sample adds confirm and run.' }),
      selected: number(3, { min: 0, max: 24, about: 'Of the sample: the count of the selected rows. With 0 the bar draws nothing, and the button of the sample shows.' }),
      asks: boolean(false, { about: 'Of the sample: gives each action a confirm, which asks before it runs.' }),
      outcome: select(['done', 'failed', 'running'], 'done', { about: 'Of the sample: how an action ends after a click. A running action turns every button off.' }),
      onDone: action('onDone', { about: 'Called after an action succeeds. A grid reads its page again.' }),
    },
    presets: {
      'one row': { selected: 1 },
      'asks first': { asks: true },
      'action fails': { outcome: 'failed' },
      'action runs': { outcome: 'running' },
      'nothing selected': { selected: 0 },
    },
  }),
];
