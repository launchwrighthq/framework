/** @jsxImportSource solid-js */
// The Tooltip, InfoTooltip, OverflowText and Popover cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { InfoTooltip, OverflowText, Popover, Tooltip } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  top: () => <Tooltip content="Copy link">{(trigger) => <button {...trigger}>Copy</button>}</Tooltip>,
  right: () => (
    <Tooltip content="Copy link" side="right">
      {(trigger) => <button {...trigger}>Copy</button>}
    </Tooltip>
  ),
  empty: () => <Tooltip content="">{(trigger) => <button {...trigger}>Copy</button>}</Tooltip>,
  info: () => <InfoTooltip text="Counted in UTC" side="bottom" />,
  overflow: () => <OverflowText text="A long name" />,
  popoverEnd: () => (
    <Popover label="Filters" side="top" align="end">
      <button>Inside</button>
    </Popover>
  ),
};
