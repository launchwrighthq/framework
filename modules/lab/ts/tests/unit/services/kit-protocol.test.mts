import { boolean, select, text, action, json } from '@launchwrighthq/ui/stories';
import { describe, expect, it } from 'vitest';
import { changedProps, isAppMessage, isFrameMessage, KIT_SOURCE, kitFrameUrl, kitHref, kitPageUrl, parseKitLocation, storyCode } from '../../../src/services/kit-protocol.mts';

describe('parseKitLocation', () => {
  it('reads the kit, the story, the preset, the props and the view of a Kit URL', () => {
    expect(parseKitLocation('/lab/kit/react/button', '?preset=danger&props=%7B%22children%22%3A%22Go%22%7D&theme=dark')).toEqual({
      kit: 'react',
      story: 'button',
      preset: 'danger',
      props: { children: 'Go' },
      view: { theme: 'dark' },
    });
  });

  it('gives no props for a props value that is not JSON', () => {
    expect(parseKitLocation('/lab/kit/solid/button', '?props=%7Bbroken')?.props).toEqual({});
  });

  it('gives undefined outside /lab/kit/ and no kit for an unknown kit name', () => {
    expect(parseKitLocation('/lab/pricing/', '')).toBeUndefined();
    expect(parseKitLocation('/lab/kit/', '')).toEqual({ kit: undefined, story: undefined, preset: undefined, props: {}, view: {} });
    expect(parseKitLocation('/lab/kit/vue/button', '')?.kit).toBeUndefined();
  });
});

describe('kitHref', () => {
  it('writes a URL that parseKitLocation reads back to the same view', () => {
    const loc = { kit: 'solid' as const, story: 'confirm-dialog', preset: 'danger', props: { open: true }, view: { device: 'phone', platform: 'telegram' } };
    const href = new URL(kitHref(loc), 'http://lab.test');
    expect(parseKitLocation(href.pathname, href.search)).toEqual(loc);
  });

  it('writes the home of the Kit section for an empty location', () => {
    expect(kitHref({})).toBe('/lab/kit/');
  });
});

describe('changedProps', () => {
  it('keeps only the props whose value differs from the base', () => {
    expect(changedProps({ a: 1, b: [1, 2], c: 'x' }, { a: 1, b: [1, 3], c: 'y' })).toEqual({ b: [1, 3], c: 'y' });
  });
});

describe('kitFrameUrl', () => {
  it('puts the switchers, the story and the props in the query of the Kit page of the app', () => {
    const url = kitFrameUrl({ kit: 'react', base: '/lab/apps/1/', config: 'apps/console/vite.config.ts' }, { theme: 'dark', locale: '' }, 'button', { size: 'sm' });
    expect(url).toBe('/lab/apps/1/~kit?theme=dark&story=button&props=%7B%22size%22%3A%22sm%22%7D');
  });
});

describe('kitPageUrl', () => {
  it('names one story at a preset with the theme under the base of a static build', () => {
    expect(kitPageUrl('/framework/kit/react/', { story: 'button', preset: 'danger', theme: 'dark' })).toBe('/framework/kit/react/~kit/index.html?story=button&preset=danger&theme=dark');
  });

  it('names a group gallery and adds the slash that a base lacks', () => {
    expect(kitPageUrl('/kit/solid', { gallery: 'group:Controls', theme: 'light' })).toBe('/kit/solid/~kit/index.html?gallery=group%3AControls&theme=light');
  });
});

describe('storyCode', () => {
  const controls = {
    variant: select(['primary', 'danger'], 'primary'),
    disabled: boolean(false),
    loading: boolean(false),
    children: text('Save'),
    label: text('Name'),
    items: json([]),
    onClick: action('onClick'),
  };

  it('writes each set prop with the children inside and leaves out false, empty and callback props', () => {
    expect(storyCode('Button', { variant: 'danger', disabled: true, loading: false, children: 'Delete', label: 'Name', items: [] }, controls)).toBe('<Button variant="danger" disabled label="Name">Delete</Button>');
  });

  it('writes a JSON prop in braces and a text with a quote as a string expression', () => {
    expect(storyCode('List', { items: [1], label: 'Say "hi"' }, controls)).toBe('<List label={"Say \\"hi\\""} items={[1]} />');
  });

  it('leaves out a control of the sample, which is no prop of the component', () => {
    const withSample = { label: text('Name'), outcome: select(['rows', 'failed'], 'rows', { sample: true }) };
    expect(storyCode('List', { label: 'Invoices', outcome: 'failed' }, withSample)).toBe('<List label="Invoices" />');
  });

  it('breaks a long prop list onto one line per prop', () => {
    const code = storyCode('Button', { variant: 'danger', disabled: true, loading: true, label: 'A long label for this button', items: [1, 2, 3] }, controls);
    expect(code.split('\n')).toEqual(['<Button', '  variant="danger"', '  disabled', '  loading', '  label="A long label for this button"', '  items={[1,2,3]}', ' />']);
  });
});

describe('message guards', () => {
  it('accepts a message of the Kit source and refuses any other', () => {
    expect(isFrameMessage({ source: KIT_SOURCE, type: 'rendered', story: 'button' })).toBe(true);
    expect(isFrameMessage({ source: 'other', type: 'rendered' })).toBe(false);
    expect(isAppMessage({ source: KIT_SOURCE, type: 'render', story: 'button', props: {} })).toBe(true);
    expect(isAppMessage({ source: KIT_SOURCE, type: 'rendered', story: 'button' })).toBe(false);
  });
});
