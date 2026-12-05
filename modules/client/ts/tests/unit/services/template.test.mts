import { describe, expect, it } from 'vitest';
import { fillTemplate, FRAMEWORK_TEMPLATE, splitTemplate } from '../../../src/services/template.mts';

const FILL = { htmlAttrs: { lang: 'de', dir: 'ltr' }, headStart: '<script>first()</script>', head: '<title>T</title>', scripts: '<script type="module" src="/e.js"></script>' };

describe('splitTemplate', () => {
  it('splits a template at the head, body and scripts markers', () => {
    expect(splitTemplate('a<!--ssr-head-->b<!--ssr-body-->c<!--ssr-scripts-->d').parts).toEqual(['a', 'b', 'c', 'd']);
  });

  it('refuses a template with a missing marker', () => {
    expect(() => splitTemplate('<html><head><!--ssr-head--></head><body><!--ssr-body--></body></html>')).toThrow(
      expect.objectContaining({ code: 'client.template.marker', message: expect.stringContaining('<!--ssr-scripts--> is missing') }),
    );
  });

  it('refuses markers out of order or repeated', () => {
    expect(() => splitTemplate('<!--ssr-body--><!--ssr-head--><!--ssr-scripts-->')).toThrow(expect.objectContaining({ code: 'client.template.marker' }));
    expect(() => splitTemplate('<!--ssr-head--><!--ssr-body--><!--ssr-scripts--><!--ssr-head-->')).toThrow(expect.objectContaining({ code: 'client.template.marker' }));
  });
});

describe('fillTemplate', () => {
  it('puts the fill at each marker and replaces the html attributes', () => {
    const filled = fillTemplate(splitTemplate('<!doctype html><html lang="en" class="x"><head><meta charset="utf-8"><!--ssr-head--></head><body><!--ssr-body--><!--ssr-scripts--></body></html>'), FILL);
    expect(filled.beforeBody).toBe('<!doctype html><html class="x" lang="de" dir="ltr"><head><script>first()</script><meta charset="utf-8"><title>T</title></head><body>');
    expect(filled.afterBody).toBe('<script type="module" src="/e.js"></script></body></html>');
  });

  it('fills the framework template of an app with no index.html', () => {
    const filled = fillTemplate(splitTemplate(FRAMEWORK_TEMPLATE), FILL);
    expect(filled.beforeBody).toBe(
      '<!doctype html><html lang="de" dir="ltr"><head><script>first()</script><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>T</title></head><body>',
    );
  });

  it('refuses a template with no head tag before the head marker', () => {
    expect(() => fillTemplate(splitTemplate('<html><!--ssr-head--><!--ssr-body--><!--ssr-scripts--></html>'), FILL)).toThrow(
      expect.objectContaining({ code: 'client.template.marker', message: expect.stringContaining('<head>') }),
    );
  });
});
