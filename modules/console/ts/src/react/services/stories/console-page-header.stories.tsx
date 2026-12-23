import { action, boolean, defineStory, json, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { ICON_NAMES } from '../icons.tsx';
import { ActionButton, type ActionButtonProps, PageHeader, type PageHeaderProps, PrimaryAction, type PrimaryActionProps } from '../page-header.tsx';
import { withoutEmpty } from './chart-samples.mts';
import { LONG_TEXT, PageStage, PathLine } from './page-samples.mts';
import { StoryConsole } from './story-console.tsx';

const FROM = '@launchwrighthq/console/react';

function ActionButtonStory(props: ActionButtonProps): ReactNode {
  return (
    <PageStage>
      <ActionButton {...props} />
    </PageStage>
  );
}

function PrimaryActionStory({ to, onClick, ...props }: Required<PrimaryActionProps>): ReactNode {
  return (
    <StoryConsole>
      <PageStage>
        <PrimaryAction {...props} {...(to === '' ? { onClick } : { to })} />
        {to === '' ? null : <PathLine />}
      </PageStage>
    </StoryConsole>
  );
}

type HeaderStoryProps = Omit<PageHeaderProps, 'actions' | 'crumbs' | 'primary'> & { actions: string; primary: PrimaryActionProps | null };

function PageHeaderStory({ actions, primary, count, ...props }: HeaderStoryProps): ReactNode {
  const second = actions === '' ? {} : { actions: <ActionButton icon="download" variant="secondary">{actions}</ActionButton> };
  return (
    <StoryConsole>
      <PageStage>
        <PageHeader {...withoutEmpty(props)} {...second} {...(primary === null ? {} : { primary })} {...(count === -1 ? {} : { count })} />
      </PageStage>
    </StoryConsole>
  );
}

export const consolePageHeaderStories: Story[] = [
  defineStory<unknown>({
    id: 'console-page-header',
    group: 'Navigation',
    component: PageHeader,
    render: PageHeaderStory,
    name: 'PageHeader',
    from: FROM,
    layout: 'fill',
    about:
      'The title, the count and the buttons of a console page. In the shell it sets the title row of the shell. This story draws it outside the shell, where it draws the whole row and no breadcrumb: the crumbs prop shows in the header of the shell only.',
    controls: {
      title: text('Operators', { about: 'The h1 of the page.' }),
      description: text('Everyone who can open this console.', { about: 'The muted line under the title.' }),
      count: json(24, { type: 'number | null', about: 'The number after the title. Null draws a placeholder. This story passes no count for -1.' }),
      countLabel: text('', { about: 'The unit of the count for assistive technology. Default: the title in lower case.' }),
      actions: text('Export', { type: 'ReactNode', about: 'The other buttons, before the primary action. This story shows the text in an ActionButton.' }),
      primary: json({ label: 'Add operator' }, { type: 'PrimaryActionProps', about: 'The main action: a label, and an icon other than the plus.' }),
    },
    presets: {
      'count is loading': { count: null },
      'title only': { description: '', count: -1, actions: '', primary: null },
      'disabled action': { primary: { label: 'Add operator', disabled: true } },
      'long title': { title: LONG_TEXT },
    },
  }),
  defineStory<unknown>({
    id: 'primary-action',
    group: 'Controls',
    component: PrimaryAction,
    render: PrimaryActionStory,
    from: FROM,
    about: 'The main action of a page: a primary button with a leading icon. A click runs onClick, or opens a console path.',
    controls: {
      label: text('Add operator', { about: 'The button text.' }),
      icon: select(ICON_NAMES, 'plus', { type: 'ConsoleIconName', about: 'The icon before the label.' }),
      to: text('', { about: 'The console path that a click opens. It works only with no onClick, so this story leaves onClick out when to has a value.' }),
      disabled: boolean(false, { about: 'Turns the button off.' }),
      onClick: action('onClick', { about: 'Called on a click.' }),
    },
    presets: {
      'opens a path': { to: '/operators/new' },
      'other icon': { label: 'Send', icon: 'send' },
      disabled: { disabled: true },
    },
  }),
  defineStory<unknown>({
    id: 'action-button',
    group: 'Controls',
    component: ActionButton,
    render: ActionButtonStory,
    from: FROM,
    about: 'The kit button with a console icon before its label. It takes every prop of Button.',
    controls: {
      children: text('Export', { about: 'The button text.' }),
      icon: select(ICON_NAMES, 'download', { type: 'ConsoleIconName', about: 'The icon before the label.' }),
      variant: select(['primary', 'secondary', 'outline', 'ghost', 'link', 'danger'], 'primary', { type: 'ButtonVariant', about: 'The weight of the action.' }),
      size: select(['xs', 'sm', 'md', 'lg'], 'md', { type: 'ButtonSize', about: 'The height and the text size.' }),
      loading: boolean(false, { about: 'Marks the button busy and blocks clicks.' }),
      disabled: boolean(false, { about: 'Turns the button off.' }),
      onClick: action('onClick', { about: 'Called on a click.' }),
    },
    presets: {
      secondary: { variant: 'secondary' },
      danger: { variant: 'danger', icon: 'trash-2', children: 'Delete project' },
      small: { size: 'sm', variant: 'secondary', icon: 'refresh-cw', children: 'Read again' },
      loading: { loading: true },
      disabled: { disabled: true },
    },
  }),
];
