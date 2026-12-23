import { boolean, defineStory, number, select, type Story } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { type ConsoleIconName, Icon, ICON_ALIASES, ICON_NAMES } from '../icons.tsx';
import { PageStage } from './page-samples.mts';

function IconStory({ name, size, every }: { name: ConsoleIconName; size: number; every: boolean }): ReactNode {
  if (!every) {
    return (
      <PageStage>
        <Icon name={name} size={size} />
      </PageStage>
    );
  }
  return (
    <PageStage>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12 }}>
        {ICON_NAMES.map((one) => (
          <span key={one} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Icon name={one} size={size} />
            {one}
          </span>
        ))}
      </div>
    </PageStage>
  );
}

export const iconStories: Story[] = [
  defineStory<unknown>({
    id: 'icon',
    group: 'Content',
    component: Icon,
    render: IconStory,
    from: '@launchwrighthq/console/react',
    about: 'An icon of the console set in the colour of the text around it. It is hidden from assistive technology, so the text beside it names the action.',
    controls: {
      name: select([...ICON_NAMES, ...Object.keys(ICON_ALIASES)], 'users', { type: 'ConsoleIconName', about: 'A lucide name of the set, or one of the short names such as card. No name gives an empty box of the same size.' }),
      size: number(18, { min: 8, max: 96, about: 'The width and the height in pixels.' }),
      every: boolean(false, { about: 'Of the sample: shows each icon of the set with its name.' }),
    },
    presets: {
      'every icon': { every: true },
      small: { size: 14 },
      large: { size: 48 },
      'short name': { name: 'card' },
    },
  }),
];
