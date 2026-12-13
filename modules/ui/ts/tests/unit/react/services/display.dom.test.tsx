/** @jsxImportSource react */
// Card of the React kit and its Solid twin, mounted in jsdom, and a React Card inside a CardFrame.
import { act, type ReactNode, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Card, type CardFrame, CardFrameContext, createCardFrame } from '../../../../src/react/index.mts';
import { kits } from '../../../support/kits.mts';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
});

function $(selector: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
}

describe.each(kits)('Card (%s kit)', (_kit, mount) => {
  it('draws a node title as the h2 of a section head that labels the section', async () => {
    unmount = await mount('cardNodeTitle', container);
    const section = $('section.lw-card');
    const head = $('section.lw-card > .lw-section-head.lw-card__header');
    const title = head.querySelector('h2.lw-section-head__title.lw-card__title');
    expect(title?.innerHTML).toBe('<span>Recent <em>activity</em></span>');
    expect(section.getAttribute('aria-labelledby')).toBe(title?.id);
  });

  it('puts the actions and the hint in the section head', async () => {
    unmount = await mount('cardNodeTitle', container);
    expect($('.lw-section-head__actions.lw-card__actions button').textContent).toBe('View all jobs');
    expect($('.lw-section-head__line .lw-info-tooltip').getAttribute('aria-label')).toBe('More information');
    expect($('.lw-card__body').textContent).toBe('42 calls');
  });
});

function FrameHead({ frame }: { frame: CardFrame }): ReactNode {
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
      <FrameHead frame={frame} />
      <CardFrameContext.Provider value={frame}>{children}</CardFrameContext.Provider>
    </div>
  );
}

describe('Card in a CardFrame', () => {
  let root: Root;

  beforeEach(() => {
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
  });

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
    expect($('.lw-card__body').textContent).toBe('42 jobs');
    expect(container.querySelector('section.lw-card')).toBeNull();
  });

  it('leaves the head to the first card while a second titled card keeps its own head', async () => {
    const frame = createCardFrame();
    await act(async () =>
      root.render(
        <Framed frame={frame}>
          <Card title="First">one</Card>
          <Card title="Second">two</Card>
        </Framed>,
      ),
    );
    expect($('[data-frame-head] h3').textContent).toBe('First');
    expect($('section.lw-card h2').textContent).toBe('Second');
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
    expect($('[data-frame-head] h3').textContent).toBe('Frame title');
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
    expect($('[data-frame-head] h3').textContent).toBe('Outer');
    expect($('section.lw-card h2').textContent).toBe('Inner');
  });
});
