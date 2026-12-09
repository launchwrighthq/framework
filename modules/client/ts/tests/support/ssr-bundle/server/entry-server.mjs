// The server entry of a hand-made web app bundle: each page renders as its name and the base, so
// a test sees which bundle answered.
import { createServerRenderer } from '../../../../src/services/server.mts';

const ENCODER = new TextEncoder();

const adapter = {
  library: 'solid',
  async stream(shell) {
    const markup = `<p>${shell.payload.page} at ${shell.payload.base}</p>`;
    return new ReadableStream({
      start(controller) {
        controller.enqueue(ENCODER.encode(markup));
        controller.close();
      },
    });
  },
};

export const library = 'solid';

export const pages = { home: { default: 'home' }, item: { default: 'item' } };

export function createRenderer(opts) {
  return createServerRenderer(adapter, { ...opts, pages, pageFiles: { home: 'src/pages/home.page.tsx' } });
}
