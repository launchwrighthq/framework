/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import type { PlacementSide } from '../../../services/placement.mts';
import { defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { LONG } from '../../../stories/services/sample-controls.mts';
import { InfoTooltip, OverflowText, Tooltip } from '../tooltip.tsx';

function TooltipStory(props: { content: string; side: PlacementSide; children: string }): JSX.Element {
  return (
    <Tooltip content={props.content} side={props.side}>
      {(trigger) => (
        <button type="button" class="lw-button lw-button--secondary lw-button--sm" {...trigger}>
          {props.children}
        </button>
      )}
    </Tooltip>
  );
}

function OverflowTextStory(props: { text: string; side: PlacementSide; width: number }): JSX.Element {
  return (
    <div style={{ width: `${props.width}px` }}>
      <OverflowText text={props.text} side={props.side} />
    </div>
  );
}

export const tooltipStories: Story[] = [
  defineStory<unknown>({
    id: 'tooltip',
    group: 'Overlays',
    component: Tooltip,
    render: TooltipStory,
    about: 'A short text that describes its trigger. It shows on hover, on focus and on a tap. It flips when its side has no room, and Escape hides it.',
    controls: {
      content: text('Archived projects stay readable.', { about: 'The text of the tooltip.' }),
      side: select(['top', 'right', 'bottom', 'left'], 'top', { about: 'The side of the trigger to try first.' }),
      children: text('Archive', { about: 'The trigger text in this story.' }),
    },
    presets: { right: { side: 'right' }, bottom: { side: 'bottom' }, left: { side: 'left' }, 'long text': { content: LONG } },
  }),
  defineStory({
    id: 'info-tooltip',
    group: 'Overlays',
    component: InfoTooltip,
    about: 'A small "i" button that explains a label in a tooltip.',
    controls: {
      text: text('Revenue counts paid invoices only.', { about: 'The explanation. It is the tooltip and the description of the button.' }),
      label: text('More information', { about: 'The accessible name of the button.' }),
      side: select(['top', 'right', 'bottom', 'left'], 'top', { about: 'The side of the button to try first.' }),
    },
    presets: { right: { side: 'right' }, 'long text': { text: LONG } },
  }),
  defineStory<unknown>({
    id: 'overflow-text',
    group: 'Overlays',
    component: OverflowText,
    render: OverflowTextStory,
    about: 'One line of text that ends with an ellipsis when it is cut. Only cut text shows the full text in a tooltip.',
    controls: {
      text: text('Website redesign for the spring campaign, second round', { about: 'The text of the line.' }),
      side: select(['top', 'right', 'bottom', 'left'], 'top', { about: 'The side of the text to try first.' }),
      width: number(200, { min: 60, max: 600, step: 10, sample: true, about: 'the width of the box around the line in this story, in pixels.' }),
    },
    presets: { bottom: { side: 'bottom' }, 'short text': { text: 'Invoice 42' }, wide: { width: 600 } },
  }),
];
