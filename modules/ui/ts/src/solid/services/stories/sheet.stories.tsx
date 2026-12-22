/** @jsxImportSource solid-js */
import { For, type JSX, Show } from 'solid-js';
import { boolean, defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { DIALOG_CONTROLS, type DialogStoryProps } from '../../../stories/services/sample-controls.mts';
import { Button } from '../button.tsx';
import { Sheet, SheetBody, SheetFooter, SheetHeader, type SheetSide, type SheetSize } from '../sheet.tsx';
import { Input } from '../text-input.tsx';
import { overlay } from './panel.mts';

interface SheetSampleProps extends DialogStoryProps {
  side: SheetSide;
  size: SheetSize;
  exclusive: boolean;
  closeLabel: string;
  fields: number;
  search: boolean;
}

function SheetStory(props: SheetSampleProps): JSX.Element {
  const { open, show, close } = overlay(props);
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open sheet
      </Button>
      <Sheet
        open={open()}
        onClose={close}
        title={props.title}
        description={props.description}
        side={props.side}
        size={props.size}
        exclusive={props.exclusive}
        closeLabel={props.closeLabel}
      >
        <Show when={props.search}>
          <SheetHeader>
            <Input label="Search" type="search" />
          </SheetHeader>
        </Show>
        <SheetBody>
          <p>{props.children}</p>
          <For each={Array.from({ length: props.fields }, (_, at) => at + 1)}>{(at) => <Input label={`Field ${at}`} />}</For>
        </SheetBody>
        <SheetFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button onClick={close}>Send a reminder</Button>
        </SheetFooter>
      </Sheet>
    </>
  );
}

export const sheetStories: Story[] = [
  defineStory<unknown>({
    id: 'sheet',
    group: 'Overlays',
    component: Sheet,
    parts: [SheetHeader, SheetBody, SheetFooter],
    render: SheetStory,
    about: 'A modal panel on one edge of the screen, with a scrim and a close button. It has the keyboard rules of a dialog. The SheetFooter stands at the bottom edge.',
    controls: {
      ...DIALOG_CONTROLS,
      title: text('Invoice details', { about: 'The heading that labels the sheet.' }),
      description: text('Northwind Studio, issued on 1 Dec 2026', { about: 'A line under the heading. It describes the sheet.' }),
      children: text('Two reminders went out, the last on 14 Dec.', { about: 'The first text of the body.', multiline: true }),
      side: select(['right', 'left', 'top', 'bottom'], 'right', { type: 'SheetSide', about: 'The edge the sheet comes from.' }),
      size: select(['sm', 'md', 'lg', 'xl', '2xl', '3xl'], 'md', { type: 'SheetSize', about: 'The width of a left or right sheet: 384, 448, 512, 576, 672 or 768 px.' }),
      exclusive: boolean(false, { about: 'Closes every other open overlay before the sheet opens.' }),
      closeLabel: text('Close', { about: 'The label of the close button.' }),
      fields: number(1, { min: 0, max: 16, about: 'Of the sample: the count of the fields in the SheetBody. Many fields make the body scroll.' }),
      search: boolean(false, { about: 'Of the sample: a search field in a SheetHeader, which stays under the title.' }),
    },
    presets: {
      open: { open: true },
      wide: { open: true, size: '3xl' },
      scrolls: { open: true, fields: 16, search: true },
      left: { open: true, side: 'left' },
      top: { open: true, side: 'top' },
      bottom: { open: true, side: 'bottom' },
    },
  }),
];
