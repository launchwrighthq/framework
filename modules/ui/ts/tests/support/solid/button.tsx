/** @jsxImportSource solid-js */
// The Button cases. The other kit has the same names.
import { createSignal, type JSX } from 'solid-js';
import { Button } from '../../../src/solid/index.mts';
import { log } from '../cases.mts';

function BusyHarness(): JSX.Element {
  const [loading, setLoading] = createSignal(false);
  return (
    <div>
      <button id="flip" onClick={() => setLoading(!loading())}>
        Flip
      </button>
      <Button class="plain" loading={loading()} onClick={() => log.push('click')}>
        Save
      </Button>
      <Button class="with-icon" loading={loading()} icon={<b />}>
        Add
      </Button>
      <Button class="square" size="icon" aria-label="Reload" loading={loading()} icon={<b />} />
      <Button class="anchor" href="/docs" loading={loading()}>
        Docs
      </Button>
    </div>
  );
}

export const cases: Record<string, () => JSX.Element> = {
  variants: () => (
    <>
      <Button variant="outline" size="xs">
        Outline
      </Button>
      <Button variant="link" size="icon-sm" aria-label="More" />
    </>
  ),
  link: () => (
    <Button href="/docs" target="_blank" rel="noopener" variant="outline">
      Docs
    </Button>
  ),
  linkOff: () => (
    <Button href="/docs" disabled onClick={() => log.push('click')}>
      Docs
    </Button>
  ),
  busyHarness: () => <BusyHarness />,
};
