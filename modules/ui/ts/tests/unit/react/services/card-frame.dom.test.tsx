/** @jsxImportSource react */
// A Card of the React kit inside a CardFrame: it gives its head to the frame and draws its body only.
import { act, type ReactNode, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Card, type CardFrame, CardFrameContext, createCardFrame } from '../../../../src/react/index.mts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function Head({ frame }: { frame: CardFrame }): ReactNode {
  const head = useSyncExternalStore(frame.subscribe, frame.head, frame.head);
  return (
    <header data-frame-head>
      <h3>{head?.title ?? 'Frame title'}</h3>
      {head?.actions}
    </header>
  );
}

function Framed({ frame, children }: { frame: CardFrame; children: ReactNode }): ReactNode {
  return (
    <div>
      <Head frame={frame} />
      <CardFrameContext.Provider value={frame}>{children}</CardFrameContext.Provider>
    </div>
  );
}

describe('Card in a CardFrame', () => {
  it('gives its title and actions to the frame and draws no head of its own', async () => {
    const frame = createCardFrame();
    await act(async () =>
      root.render(
        <Framed frame={frame}>
          <Card title="Jobs finished" actions={<button type="button">Open</button>}>
            <p>42 jobs</p>
          </Card>
        </Framed>,
      ),
    );
    expect([...container.querySelectorAll('h1, h2, h3')].map((h) => h.textContent)).toEqual(['Jobs finished']);
    expect(container.querySelector('[data-frame-head] button')?.textContent).toBe('Open');
    expect(container.querySelector('.lw-card__body')?.textContent).toBe('42 jobs');
    expect(container.querySelector('section.lw-card')).toBeNull();
  });

  it('leaves the head to the first card: a second titled card keeps its own head', async () => {
    const frame = createCardFrame();
    await act(async () =>
      root.render(
        <Framed frame={frame}>
          <Card title="First">one</Card>
          <Card title="Second">two</Card>
        </Framed>,
      ),
    );
    expect(container.querySelector('[data-frame-head] h3')?.textContent).toBe('First');
    expect(container.querySelector('section.lw-card h2')?.textContent).toBe('Second');
  });

  it('gives the head back when the card unmounts', async () => {
    const frame = createCardFrame();
    await act(async () =>
      root.render(
        <Framed frame={frame}>
          <Card title="Gone soon">body</Card>
        </Framed>,
      ),
    );
    await act(async () => root.render(<Framed frame={frame}>{null}</Framed>));
    expect(container.querySelector('[data-frame-head] h3')?.textContent).toBe('Frame title');
    expect(frame.owner()).toBeNull();
  });

  it('draws a nested titled card with its own head', async () => {
    const frame = createCardFrame();
    await act(async () =>
      root.render(
        <Framed frame={frame}>
          <Card title="Outer">
            <Card title="Inner">inner body</Card>
          </Card>
        </Framed>,
      ),
    );
    expect(container.querySelector('[data-frame-head] h3')?.textContent).toBe('Outer');
    expect(container.querySelector('section.lw-card h2')?.textContent).toBe('Inner');
  });
});
