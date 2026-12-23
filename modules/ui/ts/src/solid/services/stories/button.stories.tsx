/** @jsxImportSource solid-js */
import Ellipsis from 'lucide-solid/icons/ellipsis';
import Plus from 'lucide-solid/icons/plus';
import { type ComponentProps, type JSX, splitProps } from 'solid-js';
import { action, boolean, defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Button } from '../button.tsx';

const ICONS = { '': () => undefined, plus: () => <Plus aria-hidden="true" />, more: () => <Ellipsis aria-hidden="true" /> };

type ButtonStoryProps = Omit<ComponentProps<typeof Button>, 'icon' | 'shape'> & { icon: keyof typeof ICONS; shape: '' | 'icon' | 'circle' };

function ButtonStory(props: ButtonStoryProps): JSX.Element {
  const [local, rest] = splitProps(props, ['icon', 'shape', 'href']);
  return <Button {...rest} icon={ICONS[local.icon]()} shape={local.shape || undefined} href={local.href || undefined} />;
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
      shape: select(['', 'icon', 'circle'], '', { about: 'One icon in a box as wide as it is high. The circle is round. On a touch screen the press area is 44 px.' }),
      fullWidth: boolean(false, { about: 'Fills the width of its parent.' }),
      haptic: boolean(false, { about: 'Fires the selection haptic of the host on a click. It needs a KitProvider with a platform.' }),
      skin: text('', { about: 'Adds the class lw-button--<skin> of a look that the theme draws. The kit has no skin of its own.' }),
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
      'icon shape': { shape: 'icon', size: 'lg', icon: 'more', children: '', variant: 'secondary', 'aria-label': 'More actions' },
      circle: { shape: 'circle', size: 'lg', icon: 'plus', children: '', 'aria-label': 'Add' },
      'full width': { fullWidth: true, size: 'lg', children: 'Continue' },
      'icon only': { size: 'icon', icon: 'more', children: '', variant: 'ghost', 'aria-label': 'More actions' },
      'icon only, small': { size: 'icon-xs', icon: 'plus', children: '', variant: 'secondary', 'aria-label': 'Add' },
    },
  }),
];
