/** @jsxImportSource react */
// The Button cases. The other kit has the same names.
import { type ReactNode, useState } from 'react';
import { Button } from '../../../src/react/index.mts';
import { log } from '../cases.mts';

function BusyHarness(): ReactNode {
  const [loading, setLoading] = useState(false);
  return (
    <div>
      <button id="flip" onClick={() => setLoading(!loading)}>
        Flip
      </button>
      <Button className="plain" loading={loading} onClick={() => log.push('click')}>
        Save
      </Button>
      <Button className="with-icon" loading={loading} icon={<b />}>
        Add
      </Button>
      <Button className="square" size="icon" aria-label="Reload" loading={loading} icon={<b />} />
      <Button className="anchor" href="/docs" loading={loading}>
        Docs
      </Button>
    </div>
  );
}

export const cases: Record<string, () => ReactNode> = {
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
