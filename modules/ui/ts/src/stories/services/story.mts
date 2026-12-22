// A story: one kit component in the Lab Kit section, with the controls of its props and named
// presets. The story file of a kit imports the component; this file imports no UI library.
import { type Control, controlDefault, controlFault } from './controls.mts';

/** The groups of the Kit section, in sidebar order. A project may add its own after them. */
export const STORY_GROUPS = ['Controls', 'Inputs', 'Overlays', 'Content', 'Navigation', 'Feedback', 'Charts', 'Grid', 'Dashboard', 'Client'] as const;

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export interface StoryInput<C = unknown> {
  /** Unique in its kit; a slug such as `button` or `confirm-dialog`. */
  id: string;
  group: string;
  /** Default: the id in title case. */
  title?: string;
  /** The component that the code view names. */
  component: C;
  /** The sub-components that this story shows too, such as `DialogHeader`. They need no story of their own. */
  parts?: readonly C[];
  /** A component that wraps `component` with state or children. It gets the props of the panel. */
  render?: C;
  /** The name of the component in the code view. Default: the title without spaces. */
  name?: string;
  /** The module that the code view imports the component from, such as `@launchwrighthq/ui/react`. */
  from?: string;
  /**
   * How the stage holds the component. `centered` (default) keeps its own size, for a button or a
   * badge. `fill` gives it the full width, for a component made to fill its container.
   */
  layout?: StoryLayout;
  /** One paragraph for the top of the story. */
  about?: string;
  controls?: Record<string, Control>;
  /** Named prop sets. Picking one gives the control defaults with the preset over them. */
  presets?: Record<string, Record<string, unknown>>;
}

export type StoryLayout = 'centered' | 'fill';

export interface Story<C = unknown> extends Required<Pick<StoryInput<C>, 'id' | 'group' | 'title' | 'name' | 'component'>> {
  parts?: readonly C[] | undefined;
  render: C | undefined;
  about: string;
  from: string | undefined;
  layout: StoryLayout;
  controls: Record<string, Control>;
  presets: Record<string, Record<string, unknown>>;
}

/** What the frame sends to the Lab app for one story: plain data, no component. */
export interface StoryEntry {
  id: string;
  group: string;
  title: string;
  name: string;
  about: string;
  /** The module of the import line of the code view; none for a story that does not name it. */
  from?: string;
  layout: StoryLayout;
  controls: Record<string, Control>;
  presets: Record<string, Record<string, unknown>>;
}

export interface StoryFinding {
  id: string;
  message: string;
}

function titleOf(id: string): string {
  return id
    .split('-')
    .map((w) => w.slice(0, 1).toUpperCase() + w.slice(1))
    .join(' ');
}

export function defineStory<C>(input: StoryInput<C>): Story<C> {
  const title = input.title ?? titleOf(input.id);
  return Object.freeze({
    id: input.id,
    group: input.group,
    title,
    name: input.name ?? title.replace(/\s+/g, ''),
    component: input.component,
    parts: input.parts ?? [],
    render: input.render,
    about: input.about ?? '',
    from: input.from,
    layout: input.layout ?? 'centered',
    controls: input.controls ?? {},
    presets: input.presets ?? {},
  });
}

export function storyEntry(story: Story): StoryEntry {
  const { id, group, title, name, about, from, layout, controls, presets } = story;
  return { id, group, title, name, about, ...(from === undefined ? {} : { from }), layout, controls, presets };
}

/** The props of the controls before any edit. */
export function storyDefaults(story: Pick<Story, 'controls'>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, control] of Object.entries(story.controls)) {
    const value = controlDefault(control);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** The props of preset `name`: the defaults with the preset over them. */
export function presetProps(story: Pick<Story, 'controls' | 'presets'>, name: string | undefined): Record<string, unknown> {
  return { ...storyDefaults(story), ...(name === undefined ? {} : (story.presets[name] ?? {})) };
}

/** The faults of a list of stories of one kit: a bad or repeated id, an empty group, a default or preset value outside its control. */
export function checkStories(stories: readonly Story[]): StoryFinding[] {
  const findings: StoryFinding[] = [];
  const seen = new Set<string>();
  for (const story of stories) {
    const add = (message: string): void => void findings.push({ id: story.id, message });
    if (!ID_RE.test(story.id)) add(`the id ${JSON.stringify(story.id)} is not a slug`);
    if (seen.has(story.id)) add(`the id ${story.id} repeats`);
    seen.add(story.id);
    if (story.group.trim() === '') add('the group is empty');
    for (const [key, control] of Object.entries(story.controls)) {
      const fault = control.kind === 'action' ? undefined : controlFault(control, control.default);
      if (fault !== undefined) add(`the default of ${key} ${fault}`);
    }
    for (const [preset, props] of Object.entries(story.presets)) {
      for (const [key, value] of Object.entries(props)) {
        const control = story.controls[key];
        const fault = control === undefined ? undefined : controlFault(control, value);
        if (fault !== undefined) add(`preset ${preset}: ${key} ${fault}`);
      }
    }
  }
  return findings;
}
