import { date, defineStory, json, number, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { CellLines, CutText, PersonCell, StatePill, TimeCell } from '../grid-cells.tsx';
import { STORY_NOW_ISO } from './grid-samples.mts';

const FROM = '@launchwrighthq/console/react';
const LONG_NOTE = 'The client asked for one invoice per project and a copy to the accounting team.';
const PORTRAIT_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#8d86c9"/><circle cx="20" cy="16" r="7" fill="#fbe3f0"/><path d="M6 40a14 14 0 0 1 28 0z" fill="#fbe3f0"/></svg>';
const PORTRAIT = `data:image/svg+xml,${encodeURIComponent(PORTRAIT_SVG)}`;
const WIDTH = number(220, { min: 60, max: 600, step: 20, about: 'Of the sample: the width of the cell in px. A line that does not fit ends with an ellipsis.' });

/** A grid cell has a fixed width, which decides where a line cuts. */
function CellBox({ width, children }: { width: number; children: ReactNode }): ReactNode {
  return <div style={{ width: `${width}px` }}>{children}</div>;
}

function CutTextStory({ text: full, children, width }: { text: string; children: string; width: number }): ReactNode {
  return (
    <CellBox width={width}>
      <CutText text={full}>{children === '' ? undefined : children}</CutText>
    </CellBox>
  );
}

function CellLinesStory({ lines, width }: { lines: Array<string | null>; width: number }): ReactNode {
  return (
    <CellBox width={width}>
      <CellLines lines={lines} />
    </CellBox>
  );
}

function PersonCellStory({ width, ...person }: { name: string; handle: string; avatar: string; width: number }): ReactNode {
  return (
    <CellBox width={width}>
      <PersonCell {...person} />
    </CellBox>
  );
}

function TimeCellStory({ at, now, locale, timeZone }: { at: string; now: string; locale: string; timeZone: string }): ReactNode {
  // The text reads a new clock on its next tick only, so a new `now` is a new mount.
  return <TimeCell key={now} at={at} now={() => Date.parse(now)} {...(locale === '' ? {} : { locale })} {...(timeZone === '' ? {} : { timeZone })} />;
}

const textCellStories: Story[] = [
  defineStory<unknown>({
    id: 'cut-text',
    group: 'Grid',
    component: CutText,
    render: CutTextStory,
    from: FROM,
    about: 'One line of text that ends with an ellipsis when it does not fit. A hover of half a second on a cut line shows the full text in a tooltip.',
    controls: {
      text: text(LONG_NOTE, { about: 'The full text, for the tooltip.' }),
      children: text('', { type: 'ReactNode', about: 'What the line shows. Default: the text.' }),
      width: WIDTH,
    },
    presets: {
      'fits the line': { text: 'Paid by bank transfer.' },
      'other line': { children: 'A note of the client about the invoices', width: 160 },
    },
  }),
  defineStory<unknown>({
    id: 'cell-lines',
    group: 'Grid',
    component: CellLines,
    render: CellLinesStory,
    from: FROM,
    about: 'A cell of two or more lines, such as a name over an email. Each line cuts on its own, and an empty line takes no space.',
    controls: {
      lines: json(['Ada Keller', 'ada.keller@example.com'], { type: 'ReadonlyArray<string | null | undefined>', about: 'The lines. The first is the main one.' }),
      width: WIDTH,
    },
    presets: {
      'three lines': { lines: ['INV-1048', 'Ada Keller', 'Due on 14 Jan 2027'] },
      'one line is empty': { lines: ['Bruno Lindt', null] },
      cut: { lines: ['Ada Keller', LONG_NOTE], width: 140 },
    },
  }),
  defineStory<unknown>({
    id: 'person-cell',
    group: 'Grid',
    component: PersonCell,
    render: PersonCellStory,
    from: FROM,
    about: 'A person in a grid: an image or the initials, the name, and a handle under it.',
    controls: {
      name: text('Ada Keller', { about: 'The name of the person. The initials come from it.' }),
      handle: text('ada.keller@example.com', { type: 'string | null', about: 'The second line, such as a handle or an email.' }),
      avatar: text('', { type: 'string | null', about: 'The URL of an image. Without one the initials show.' }),
      width: WIDTH,
    },
    presets: {
      'with image': { avatar: PORTRAIT },
      'name only': { handle: '' },
      cut: { name: 'Bartholomew Featherstone-Hollingsworth', handle: 'bartholomew.featherstone@example.com', width: 160 },
    },
  }),
];

const stateCellStories: Story[] = [
  defineStory<unknown>({
    id: 'state-pill',
    group: 'Grid',
    component: StatePill,
    from: FROM,
    about: 'A state as a coloured pill, such as a role or Pending. The word carries the meaning, not the colour.',
    controls: {
      tone: select(['neutral', 'info', 'success', 'warning', 'error', 'primary'], 'neutral', {
        type: 'PillTone',
        about: 'The colour. primary is the brand colour, for the state that matters most.',
      }),
      children: text('Draft', { type: 'ReactNode', about: 'The word of the state.' }),
    },
    presets: {
      info: { tone: 'info', children: 'Sent' },
      success: { tone: 'success', children: 'Paid' },
      warning: { tone: 'warning', children: 'Pending' },
      error: { tone: 'error', children: 'Overdue' },
      primary: { tone: 'primary', children: 'Owner' },
    },
  }),
  defineStory<unknown>({
    id: 'time-cell',
    group: 'Grid',
    component: TimeCell,
    render: TimeCellStory,
    from: FROM,
    about: 'A time as "5 minutes ago". The exact time, to the second and with its zone, shows in a tooltip on hover and focus.',
    controls: {
      at: date('2026-12-15T09:55:00Z', { type: 'string | number | Date | null', about: 'The time: an ISO text, a Date or milliseconds. An empty value shows a dash.' }),
      now: date(STORY_NOW_ISO, { type: '() => number', about: 'The clock. The sample makes a fixed clock of the date. Default: the clock of the page.' }),
      locale: select(['', 'en', 'de', 'fr', 'ja'], 'en', { about: 'The language of the text. Default: the locale of the page.' }),
      timeZone: select(['', 'UTC', 'Europe/Berlin', 'America/New_York'], 'UTC', { about: 'The zone of the exact time. Default: the zone of the page.' }),
    },
    presets: {
      yesterday: { at: '2026-12-14T09:00:00Z' },
      'last year': { at: '2025-06-01T12:00:00Z' },
      'in the future': { at: '2026-12-18T10:00:00Z' },
      'no time': { at: '' },
      german: { locale: 'de', timeZone: 'Europe/Berlin' },
    },
  }),
];

export const gridCellStories: Story[] = [...textCellStories, ...stateCellStories];
