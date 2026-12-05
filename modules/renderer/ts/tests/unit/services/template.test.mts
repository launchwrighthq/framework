import { z } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { defineTemplate, h, PRESETS } from '../../../src/index.mts';

const schema = z.object({ title: z.string() });
const render = (): string => '<svg/>';

describe('defineTemplate', () => {
  it('resolves a preset size and defaults the version to 1', () => {
    const t = defineTemplate({ id: 'tg.card', size: 'telegramPhoto', schema, render });
    expect(t.size).toEqual({ width: 1280, height: 720 });
    expect(t.version).toBe('1');
    expect(Object.isFrozen(t)).toBe(true);
  });

  it('has the presets og 1200x630, telegramPhoto 1280x720 and shareCard 1600x1200', () => {
    expect(PRESETS).toEqual({
      og: { width: 1200, height: 630 },
      telegramPhoto: { width: 1280, height: 720 },
      shareCard: { width: 1600, height: 1200 },
    });
  });

  it('refuses a bad id, version, size or motion with renderer.template.invalid', () => {
    const bad = [
      { id: 'Og.Card', size: 'og' },
      { id: 'og..card', size: 'og' },
      { id: 'og/card', size: 'og' },
      { id: 'og.card', size: 'og', version: 'v 2' },
      { id: 'og.card', size: 'poster' },
      { id: 'og.card', size: { width: 0, height: 10 } },
      { id: 'og.card', size: { width: 5000, height: 10 } },
      { id: 'og.card', size: 'og', motion: { fps: 0, frames: 2 } },
      { id: 'og.card', size: 'og', motion: { fps: 24, frames: 0 } },
      { id: 'og.card', size: 'og', maxBytes: -1 },
    ];
    const notRefused = bad.filter((def) => {
      try {
        defineTemplate({ ...(def as { id: string; size: 'og' }), schema, render });
        return true;
      } catch (error) {
        return (error as { code?: unknown }).code !== 'renderer.template.invalid';
      }
    });
    expect(notRefused).toEqual([]);
  });
});

describe('h', () => {
  it('builds the object form of an element and drops empty children', () => {
    expect(h('div', { style: { display: 'flex' } }, 'a', null, false, h('span', null, 'b'))).toEqual({
      type: 'div',
      props: { style: { display: 'flex' }, children: ['a', { type: 'span', props: { children: 'b' } }] },
    });
    expect(h('div')).toEqual({ type: 'div', props: {} });
  });
});
