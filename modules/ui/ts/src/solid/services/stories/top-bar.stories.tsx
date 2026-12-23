/** @jsxImportSource solid-js */
import ArrowLeft from 'lucide-solid/icons/arrow-left';
import Search from 'lucide-solid/icons/search';
import type { JSX } from 'solid-js';
import { boolean, defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Button } from '../button.tsx';
import { TopBar } from '../top-bar.tsx';

interface TopBarStoryProps {
  title: string;
  align: 'start' | 'center';
  ground: 'solid' | 'clear';
  placement: 'sticky' | 'static';
  actions: boolean;
  below: string;
}

function TopBarStory(props: TopBarStoryProps): JSX.Element {
  const back = (): JSX.Element => (
    <Button variant="ghost" size="icon" aria-label="Back">
      <ArrowLeft aria-hidden="true" />
    </Button>
  );
  const search = (): JSX.Element => (
    <Button variant="ghost" size="icon" aria-label="Search">
      <Search aria-hidden="true" />
    </Button>
  );
  return (
    <TopBar title={props.title} align={props.align} ground={props.ground} placement={props.placement} start={props.actions ? back() : undefined} end={props.actions ? search() : undefined}>
      {props.below || undefined}
    </TopBar>
  );
}

export const topBarStories: Story[] = [
  defineStory<unknown>({
    id: 'top-bar',
    layout: 'fill',
    group: 'Client',
    component: TopBar,
    render: TopBarStory,
    about: 'The bar at the top of a screen, clear of the safe area. It stays while the page scrolls and gets its line when the page moves under it.',
    controls: {
      title: text('Library', { about: 'The title of the screen.' }),
      align: select(['start', 'center'], 'start', { about: 'The place of the title.' }),
      ground: select(['solid', 'clear'], 'solid', { about: 'Clear shows the page through the bar until the page scrolls.' }),
      placement: select(['sticky', 'static'], 'sticky', { about: 'Sticky stays at the top while the page scrolls.' }),
      actions: boolean(true, { sample: true, about: 'adds a back button at the start and a search button at the end.' }),
      below: text('', { sample: true, about: 'the content of the second row.' }),
    },
    presets: {
      centered: { align: 'center' },
      'title only': { actions: false },
      'second row': { below: '12 items in 3 folders' },
      'long text': { align: 'center', title: 'Everything that you saved for later, in every folder and on every device' },
    },
  }),
];
