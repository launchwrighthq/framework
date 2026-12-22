/** @jsxImportSource solid-js */
import { For, type JSX, Show } from 'solid-js';
import { action, boolean, defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { DIALOG_CONTROLS, type DialogStoryProps } from '../../../stories/services/sample-controls.mts';
import { scene } from '../../../stories/services/sample-media.mts';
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
  drag: boolean;
  centred: boolean;
  picture: boolean;
  steps: boolean;
  onBack: () => void;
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
        drag={props.drag}
        centred={props.centred}
        ground={props.picture ? <img src={scene(1, 600, 900)} alt="" style={{ opacity: 0.35 }} /> : undefined}
        onBack={props.steps ? () => props.onBack() : undefined}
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
      drag: boolean(false, { about: 'Closes the sheet with a drag to its edge, and with a swipe from the leading screen edge.' }),
      centred: boolean(false, { about: 'Puts the sheet in the middle of the screen from 640 px on. Under it the sheet comes from the bottom.' }),
      onBack: action('onBack', { about: 'Goes one step back. It draws a back button, and the back button of the host calls it.' }),
      steps: boolean(false, { about: 'Of the sample: gives the sheet an onBack.' }),
      picture: boolean(false, { about: 'Of the sample: a picture as the ground of the sheet.' }),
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
      drag: { open: true, side: 'bottom', drag: true },
      centred: { open: true, centred: true, drag: true },
      steps: { open: true, steps: true },
      ground: { open: true, side: 'bottom', drag: true, picture: true },
    },
  }),
];
