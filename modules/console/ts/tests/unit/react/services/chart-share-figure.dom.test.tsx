/** @jsxImportSource react */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ShareFigure } from '../../../../src/react/index.mts';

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

describe('ShareFigure', () => {
  it('is plain text without a hint', async () => {
    await act(async () => root.render(<ShareFigure share="33%" />));
    expect([container.textContent, container.querySelector('button')]).toEqual(['33%', null]);
  });

  it('is named by its sentence, and a click shows the sentence', async () => {
    await act(async () => root.render(<ShareFigure share="33%" hint="33% of Registered" />));
    const button = container.querySelector('button') as HTMLButtonElement;
    const bubble = container.querySelector('[role="tooltip"]') as HTMLElement;
    expect([button.textContent, button.getAttribute('aria-label'), bubble.hidden]).toEqual(['33%', '33% of Registered', true]);
    await act(async () => button.click());
    expect([bubble.textContent, bubble.hidden]).toEqual(['33% of Registered', false]);
  });
});
