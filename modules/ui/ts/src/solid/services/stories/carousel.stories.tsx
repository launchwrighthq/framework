/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { scene, SCENE_NAMES } from '../../../stories/services/sample-media.mts';
import { Carousel } from '../carousel.tsx';
import { Image } from '../image.tsx';
import { controlled } from './panel.mts';

interface CarouselStoryProps {
  label: string;
  count: number;
  index: number;
  autoplayMs: number;
  indicator: 'dots' | 'bars' | 'none';
  arrows: boolean;
  tone: 'art' | 'ground';
  onChange: (index: number) => void;
}

function CarouselStory(props: CarouselStoryProps): JSX.Element {
  const [index, change] = controlled(
    () => props.index,
    (next) => props.onChange(next),
  );
  return (
    <div style={{ 'max-width': '720px', margin: '0 auto' }}>
      <Carousel
        label={props.label}
        count={props.count}
        index={index()}
        onChange={change}
        autoplayMs={props.autoplayMs || undefined}
        indicator={props.indicator}
        arrows={props.arrows}
        tone={props.tone}
        renderSlide={(i) => <Image src={scene(i)} alt={SCENE_NAMES[i % SCENE_NAMES.length] ?? ''} loading="eager" />}
      />
    </div>
  );
}

export const carouselStories: Story[] = [
  defineStory<unknown>({
    id: 'carousel',
    layout: 'fill',
    group: 'Client',
    component: Carousel,
    render: CarouselStory,
    about: 'One slide at a time: by finger, mouse drag, arrow key, button and time. The time stands still under the pointer, on the keyboard focus, on a hidden page and off the screen. Reduced motion starts it paused.',
    controls: {
      label: text('Places', { about: 'The name of the carousel for assistive technology.' }),
      count: number(5, { min: 1, max: 12, about: 'The count of slides.' }),
      index: number(0, { min: 0, max: 11, about: 'The slide on screen, from 0.' }),
      autoplayMs: number(0, { min: 0, max: 20000, step: 500, about: 'The time of one slide in milliseconds. 0 passes none.' }),
      indicator: select(['dots', 'bars', 'none'], 'dots', { about: 'The marks of the slides.' }),
      arrows: boolean(true, { about: 'The previous and the next button, for a pointer that hovers.' }),
      tone: select(['art', 'ground'], 'art', { about: 'The controls over the slides or under them.' }),
      onChange: action('onChange', { about: 'Called with the slide on screen.' }),
    },
    presets: { autoplay: { autoplayMs: 5000 }, 'timed bars': { autoplayMs: 5000, indicator: 'bars' }, 'controls under': { tone: 'ground' }, 'one slide': { count: 1 } },
  }),
];
