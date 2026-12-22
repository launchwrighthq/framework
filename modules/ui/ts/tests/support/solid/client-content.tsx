/** @jsxImportSource solid-js */
// The cases of the client figures, rows and the app loader. The other kit has the same names.
import { createSignal, type JSX } from 'solid-js';
import { Accordion, AppLoader, CheckMark, Countdown, Divider, FitText, ListRow } from '../../../src/solid/index.mts';

const NOW = Date.UTC(2030, 0, 1);
const clock = (): number => NOW;
const ignore = (): void => undefined;

const SECTIONS = [
  { id: 'a', title: 'First', content: 'One', end: '1' },
  { id: 'b', title: 'Second', content: 'Two', disabled: true },
  { id: 'c', title: 'Third', content: 'Three' },
];

function Wait(): JSX.Element {
  const [waiting, setWaiting] = createSignal(true);
  return (
    <>
      <AppLoader waiting={waiting()} delayMs={100} minSeenMs={300} />
      <button type="button" onClick={() => setWaiting(!waiting())}>
        flip
      </button>
    </>
  );
}

function Sale(): JSX.Element {
  const [until] = createSignal(Date.now() + 2000);
  const [ends, setEnds] = createSignal(0);
  return (
    <>
      <Countdown until={until()} now={Date.now} ended="Over" onEnd={() => setEnds(ends() + 1)} />
      <output>{ends()}</output>
    </>
  );
}

export const cases: Record<string, () => JSX.Element> = {
  boxes: () => <Countdown until={NOW + 187_384_000} now={clock} label="Sale ends in" locale="en" size="lg" />,
  pill: () => <Countdown until={new Date(NOW + 7_447_000)} now={clock} look="pill" locale="en" />,
  over: () => <Countdown until={NOW} now={clock} ended="Over" />,
  none: () => <Countdown until={null} now={clock} />,
  sale: () => <Sale />,
  marks: () => (
    <>
      <CheckMark label="Paid" size="lg" />
      <CheckMark tone="muted" />
    </>
  ),
  fitText: () => <FitText text="Your order is on its way" />,
  dividers: () => (
    <>
      <Divider />
      <Divider label="or" align="start" />
    </>
  ),
  rows: () => (
    <>
      <ListRow id="button" title="Order" description="Thursday" lead={<b />} end="$48" onClick={ignore} action={<i />} />
      <ListRow id="link" title="Help" href="/help" chevron={false} />
      <ListRow id="dead" title="Archive" href="/archive" disabled />
      <ListRow id="text" title="Plan" end="Team" />
    </>
  ),
  accordion: () => <Accordion items={SECTIONS} defaultOpen={['a']} headingLevel={2} />,
  accordionMultiple: () => <Accordion items={SECTIONS} multiple defaultOpen={['a']} />,
  accordionOwned: () => <Accordion items={SECTIONS} open={['c']} />,
  loaderNow: () => (
    <AppLoader waiting delayMs={0} place="box" cover>
      Opening
    </AppLoader>
  ),
  loaderIdle: () => <AppLoader waiting={false} />,
  wait: () => <Wait />,
};
