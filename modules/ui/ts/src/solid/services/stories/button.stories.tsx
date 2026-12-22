/** @jsxImportSource solid-js */
import Ellipsis from 'lucide-solid/icons/ellipsis';
import Plus from 'lucide-solid/icons/plus';
import { type ComponentProps, type JSX, splitProps } from 'solid-js';
import { action, boolean, defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Button } from '../button.tsx';

const ICONS = { '': () => undefined, plus: () => <Plus aria-hidden="true" />, more: () => <Ellipsis aria-hidden="true" /> };

function ButtonStory(props: Omit<ComponentProps<typeof Button>, 'icon'> & { icon: keyof typeof ICONS }): JSX.Element {
  const [local, rest] = splitProps(props, ['icon', 'href']);
  return <Button {...rest} icon={ICONS[local.icon]()} href={local.href || undefined} />;
}

export const buttonStories: Story[] = [
  defineStory<unknown>({
    id: 'button',
    group: 'Controls',
    component: Button,
    render: ButtonStory,
    about: 'A button that starts one action, or a link with the look of one. The variant gives the weight of the action, and loading blocks a second click.',
    controls: {
      children: text('Save changes', { about: 'The button text.' }),
      // The empty option is no icon: the generated usage leaves an empty value out.
      icon: select(['', 'plus', 'more'], '', { type: 'JSX.Element', about: 'A leading lucide icon, such as the plus icon of a create action.' }),
      variant: select(['primary', 'secondary', 'outline', 'ghost', 'link', 'danger'], 'primary', { type: 'ButtonVariant', about: 'The weight of the action. Danger is for a destructive action.' }),
      size: select(['xs', 'sm', 'md', 'lg', 'icon', 'icon-sm', 'icon-xs'], 'md', { type: 'ButtonSize', about: 'The height and the text size. An icon size is a square for one icon.' }),
      loading: boolean(false, { about: 'Marks the button busy (aria-busy) and blocks clicks. The spinner shows after 200 ms and stays 400 ms at least.' }),
      disabled: boolean(false, { about: 'Turns the button off.' }),
      href: text('', { about: 'Renders a link to this address.' }),
      'aria-label': text('', { about: 'The accessible name of a button with an icon only.' }),
      onClick: action('onClick', { about: 'Called on a click.' }),
    },
    presets: {
      danger: { variant: 'danger', children: 'Delete project' },
      outline: { variant: 'outline', children: 'Export' },
      ghost: { variant: 'ghost', children: 'Cancel' },
      link: { variant: 'link', children: 'View all' },
      'with href': { variant: 'outline', children: 'Open the docs', href: '#docs' },
      loading: { loading: true, children: 'Save' },
      disabled: { disabled: true },
      'extra small': { size: 'xs', children: 'Add', icon: 'plus', variant: 'secondary' },
      small: { size: 'sm', variant: 'secondary', children: 'Export' },
      large: { size: 'lg' },
      'with icon': { icon: 'plus', children: 'New item' },
      'icon only': { size: 'icon', icon: 'more', children: '', variant: 'ghost', 'aria-label': 'More actions' },
      'icon only, small': { size: 'icon-xs', icon: 'plus', children: '', variant: 'secondary', 'aria-label': 'Add' },
    },
  }),
];
