import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { minifyHtml, squeezeHtml, stripSvgComments } from '../../../src/index.mts';
import { listFiles, outDir, rejection, text, viteBuild } from '../../support/build.mts';

describe('squeezeHtml', () => {
  it('drops comments and formatting whitespace, and keeps one space on a line', () => {
    const html = '<html>\n  <body>\n    <!-- a note -->\n    <p>a <b>b</b> <i>c</i></p>\n  </body>\n</html>\n';
    expect(squeezeHtml(html)).toBe('<html><body><p>a <b>b</b> <i>c</i></p></body></html>');
  });

  it('keeps the SSR and app markers and %NAME% placeholders', () => {
    const html = '<head>\n  <!--app-head-->\n  <!-- drop -->\n</head>\n<body><div id="app"><!--ssr-outlet--></div><p>%TITLE%</p></body>';
    expect(squeezeHtml(html)).toBe('<head><!--app-head--></head><body><div id="app"><!--ssr-outlet--></div><p>%TITLE%</p></body>');
  });

  it('minifies a classic and a module inline script', () => {
    const html = '<script>\n  // note\n  var answer = 40 + 2;\n  window.answer = answer;\n</script>\n<script type="module">\n  const x = 1;\n  console.log(x);\n</script>';
    const out = squeezeHtml(html);
    expect(out).not.toContain('note');
    expect(out).toMatch(/^<script>[^\n]*answer[^\n]*<\/script><script type="module">[^\n]*console\.log[^\n]*<\/script>$/);
  });

  it('leaves a script body with a marker exactly as written', () => {
    const body = '\n  window.__data = %DATA%; /*__BOOT_REPORT__*/\n';
    expect(squeezeHtml(`<script>${body}</script>`)).toBe(`<script>${body}</script>`);
  });

  it('compacts JSON scripts and leaves unknown script types alone', () => {
    const html = '<script type="application/ld+json">\n { "a": 1,\n "b": "</x>" }\n</script><script type="text/template">\n  <b> keep </b>\n</script>';
    expect(squeezeHtml(html)).toBe('<script type="application/ld+json">{"a":1,"b":"<\\/x>"}</script><script type="text/template">\n  <b> keep </b>\n</script>');
  });

  it('keeps style, pre and textarea bodies as written', () => {
    const html = '<style>\n  /*__SPLASH__*/ a { color: red; }\n</style>\n<pre>\n a   b\n</pre>\n<textarea>  x  </textarea>';
    expect(squeezeHtml(html)).toBe('<style>\n  /*__SPLASH__*/ a { color: red; }\n</style><pre>\n a   b\n</pre><textarea>  x  </textarea>');
  });

  it('keeps a project marker given as a string', () => {
    expect(squeezeHtml('<div><!-- keep:me --><!-- drop --></div>', { markers: ['keep:me'] })).toBe('<div><!-- keep:me --></div>');
  });

  it('throws LaunchwrightError for an inline script that does not parse', () => {
    const err = (() => {
      try {
        squeezeHtml('<script>let = ;</script>');
      } catch (e) {
        return e;
      }
      throw new Error('expected a throw');
    })();
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('build.minify.script');
  });

  it('throws LaunchwrightError for invalid inline JSON', () => {
    expect(() => squeezeHtml('<script type="application/json">{ nope }</script>')).toThrow(/invalid JSON/);
  });
});

describe('stripSvgComments', () => {
  it('drops comments and line-break whitespace between tags', () => {
    expect(stripSvgComments('<svg>\n  <!-- Figma 1:2 -->\n  <rect width="1" />\n</svg>\n')).toBe('<svg><rect width="1" /></svg>');
  });
});

describe('minifyHtml plugin', () => {
  it('squeezes the built document and the public SVG, and keeps every marker', async () => {
    const dir = await outDir();
    await viteBuild('vanilla', { build: { outDir: dir, emptyOutDir: true }, plugins: [minifyHtml()] });
    const html = await text(join(dir, 'index.html'));
    expect(html.split('\n')).toHaveLength(3);
    expect(html).not.toContain('design file');
    expect(html).not.toContain('This comment goes');
    expect(html).toContain('<!--app-head-->');
    expect(html).toContain('<div id="app"><!--ssr-outlet--></div>');
    expect(html).toContain('<script>window.__lwData = %LW_DATA%;</script>');
    expect(html).toContain('<script>window.__lwBoot={started:Date.now(),name:`vanilla`};</script>');
    expect(html).toContain('{"@context":"https://schema.org","@type":"WebSite","name":"Vanilla"}');
    expect(html).toContain('<pre>\n  keep   this\n    </pre>');
    expect(await text(join(dir, 'icon.svg'))).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" /></svg>');
  });

  it('leaves SVG files alone with svg: false', async () => {
    const dir = await outDir();
    await viteBuild('vanilla', { build: { outDir: dir, emptyOutDir: true }, plugins: [minifyHtml({ svg: false })] });
    expect(await text(join(dir, 'icon.svg'))).toContain('Figma node');
    expect(await listFiles(dir)).toContain('index.html');
  });

  it('fails the build and names the document when a marker is lost', async () => {
    const dir = await outDir();
    const err = await rejection(
      viteBuild('vanilla', {
        build: { outDir: dir, emptyOutDir: true },
        // A marker that only the source formatting matches: the squeeze must remove it.
        plugins: [minifyHtml({ markers: [/<\/title>\s+<!--/] })],
      }),
    );
    expect(err.message).toContain('index.html: the HTML squeeze lost 1 of 1 matches of marker <\\/title>\\s+<!--');
  });
});
