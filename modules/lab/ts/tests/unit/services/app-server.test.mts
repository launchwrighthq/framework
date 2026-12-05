import type { IndexHtmlTransformContext } from 'vite';
import { describe, expect, it } from 'vitest';
import { labTokenPlugin } from '../../../src/services/app-server.mts';

describe('labTokenPlugin', () => {
  it('puts the session token in a meta tag of the head', async () => {
    const hook = labTokenPlugin('tok-1').transformIndexHtml;
    const run = typeof hook === 'function' ? hook : hook?.handler;
    const tags = await run?.call({} as never, '<html></html>', { path: '/lab/', filename: 'index.html' } as IndexHtmlTransformContext);
    expect(tags).toEqual([{ tag: 'meta', attrs: { name: 'lab-token', content: 'tok-1' }, injectTo: 'head' }]);
  });
});
