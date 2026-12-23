import { action, defineStory, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { Link, type LinkProps } from '../router.tsx';
import { PageStage, PathLine } from './page-samples.mts';
import { StoryConsole } from './story-console.tsx';

function LinkStory(props: LinkProps): ReactNode {
  return (
    <StoryConsole>
      <PageStage>
        <Link {...props} />
        <PathLine />
      </PageStage>
    </StoryConsole>
  );
}

export const linkStories: Story[] = [
  defineStory<unknown>({
    id: 'link',
    group: 'Navigation',
    component: Link,
    render: LinkStory,
    from: '@launchwrighthq/console/react',
    about: 'A link to a console page. A plain click opens the page with no reload, and the leave guard of a form can hold it. A click with a modifier key works as on any link. This story uses a router in memory, so a click changes the path under the link only.',
    controls: {
      children: text('View the invoice', { type: 'ReactNode', about: 'The text of the link.' }),
      to: text('/invoices/2042', { about: 'The console path, with an optional query.' }),
      onClick: action('onClick', { about: 'Called before the page opens. preventDefault() keeps the page.' }),
    },
    presets: {
      'with a query': { children: 'View open invoices', to: '/invoices?status=open' },
      'first page': { children: 'Back to the dashboard', to: '/' },
    },
  }),
];
