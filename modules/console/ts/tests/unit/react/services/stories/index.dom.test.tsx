// The console stories: every visual part that the console exports has a story, no id repeats one of
// the ui kit, and each preset draws without an error.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stories as kitStories } from '@launchwrighthq/ui/react/stories';
import { checkStories, presetProps, type Story } from '@launchwrighthq/ui/stories';
import { cleanup, render } from '@testing-library/react';
import { type ComponentType, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as consoleKit from '../../../../../src/react/index.mts';
import * as boardKit from '../../../../../src/react/services/board.tsx';
import * as chartKit from '../../../../../src/react/services/charts.tsx';
import { stories } from '../../../../../src/react/services/stories/index.mts';
import WorldMap from '../../../../../src/react/services/world-map.tsx';

/** The allow list of the function exports with no story. It only shrinks. */
const ALLOW_LIST = join(dirname(fileURLToPath(import.meta.url)), '../../../../../../../../tools/fixtures/kit-stories/allowed.txt');
const PATHS = ['@launchwrighthq/console/react', '@launchwrighthq/console/react/charts', '@launchwrighthq/console/react/board', '@launchwrighthq/console/world-map'];

const kit: Record<string, unknown> = { ...consoleKit, ...chartKit, ...boardKit, WorldMap };
const exported = Object.keys(kit)
  .filter((name) => /^[A-Z][a-z]/.test(name) && typeof kit[name] === 'function')
  .sort();
const covered = new Set<unknown>([...kitStories, ...stories].flatMap((s) => [s.component, ...(s.parts ?? [])]));
const allowed = readFileSync(ALLOW_LIST, 'utf8')
  .split('\n')
  .flatMap((line) => (line.startsWith('console ') ? [line.slice('console '.length).trim()] : []));

/** Each story at its defaults and at each preset. */
const examples = stories.flatMap((story) => [undefined, ...Object.keys(story.presets)].map((preset) => ({ story, preset })));

function draw(story: Story, preset: string | undefined): void {
  const view = (story.render ?? story.component) as ComponentType<Record<string, unknown>>;
  render(createElement(view, presetProps(story, preset)));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('console stories', () => {
  it('pass every check of checkStories beside the stories of the ui kit', () => {
    expect(checkStories([...kitStories, ...stories])).toEqual([]);
  });

  it('give each visual part of the console a story', () => {
    expect(exported.filter((name) => !allowed.includes(name) && !covered.has(kit[name]))).toEqual([]);
  });

  it('keep no stale name in the allow list', () => {
    expect(allowed.filter((name) => !exported.includes(name) || covered.has(kit[name]))).toEqual([]);
  });

  it('name the import path of each part', () => {
    expect(stories.filter((s) => !PATHS.includes(s.from ?? '')).map((s) => s.id)).toEqual([]);
  });

  it('draw the defaults and each preset without an error', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failed = examples.flatMap(({ story, preset }) => {
      errors.mockClear();
      draw(story, preset);
      cleanup();
      return errors.mock.calls.length === 0 ? [] : [`${story.id} ${preset ?? 'default'}: ${String(errors.mock.calls[0]?.[0])}`];
    });
    expect(failed).toEqual([]);
  });
});
