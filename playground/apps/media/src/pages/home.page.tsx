/** @jsxImportSource solid-js */
import { head as defineHead } from '@launchwrighthq/client/solid';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import Trophy from 'lucide-solid/icons/trophy';
import { FEATURED, NEW_RELEASES, PICKS, TRENDING } from '../catalogue.mts';
import { HeroCarousel } from '../components/hero-carousel.tsx';
import { Rail } from '../components/rail.tsx';
import { href } from '../screens.mts';

export const head = defineHead(() => ({ title: 'Stories' }));

/** The first screen: featured stories, a rewards banner and three rails. */
export default function Home() {
  return (
    <main class="media-page media-home">
      <HeroCarousel stories={FEATURED} />
      <a class="media-promo" href={href('rewards')}>
        <span class="media-promo__text">
          <span class="media-promo__live">Daily bonus</span>
          <strong>Watch and earn</strong>
          <span class="media-promo__chip">Up to 200 coins a day</span>
        </span>
        <Trophy class="media-promo__art" size={96} stroke-width={1.4} aria-hidden="true" />
        <span class="media-promo__go" aria-hidden="true">
          <ChevronRight size={22} />
        </span>
      </a>
      <Rail title="New releases" stories={NEW_RELEASES} />
      <Rail title="Trending now" stories={TRENDING} ranked more={href('ranking')} />
      <Rail title="Picked for you" stories={PICKS} />
    </main>
  );
}
