/** @jsxImportSource solid-js */
import Clapperboard from 'lucide-solid/icons/clapperboard';
import Coins from 'lucide-solid/icons/coins';
import Crown from 'lucide-solid/icons/crown';
import Gift from 'lucide-solid/icons/gift';
import Search from 'lucide-solid/icons/search';
import { useNavigate } from '@solidjs/router';
import { coins } from '../state.mts';
import { href } from '../screens.mts';

/** The app bar: the brand, the search field, the rewards and coin links, and the plan action. */
export function TopBar() {
  const navigate = useNavigate();
  const onSearch = (event: SubmitEvent) => {
    event.preventDefault();
    const q = new FormData(event.currentTarget as HTMLFormElement).get('q');
    navigate(href('browse', typeof q === 'string' && q !== '' ? { q } : {}));
  };
  return (
    <header class="media-top">
      <a class="media-top__brand" href={href('home')} aria-label="Stories home">
        <Clapperboard size={20} stroke-width={2.4} />
      </a>
      <form class="media-top__search" role="search" onSubmit={onSearch}>
        <Search size={16} aria-hidden="true" />
        <input name="q" type="search" placeholder="Search" aria-label="Search stories" autocomplete="off" />
      </form>
      <a class="media-top__icon" href={href('rewards')} aria-label="Rewards">
        <Gift size={22} />
      </a>
      <a class="media-top__coins" href={href('rewards')} aria-label={`${coins()} coins`}>
        <Coins size={16} />
        <span>{coins()}</span>
      </a>
      <a class="media-top__plus" href={href('plans')}>
        <Crown size={15} stroke-width={2.4} />
        Plus
      </a>
    </header>
  );
}
