/** @jsxImportSource solid-js */
import { head as defineHead } from '@launchwrighthq/client/solid';
import CalendarCheck from 'lucide-solid/icons/calendar-check';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import Coins from 'lucide-solid/icons/coins';
import Sparkles from 'lucide-solid/icons/sparkles';
import Star from 'lucide-solid/icons/star';
import Timer from 'lucide-solid/icons/timer';
import UserPlus from 'lucide-solid/icons/user-plus';
import { For } from 'solid-js';
import { useHostBack } from '../components/host-back.tsx';
import { type Reward, RewardCard } from '../components/reward-card.tsx';
import { href } from '../screens.mts';
import { claimed, claimReward, coins } from '../state.mts';

export const head = defineHead(() => ({ title: 'Rewards' }));

const REWARDS: readonly Reward[] = [
  { id: 'watch-3', title: 'Watch 3 episodes today', coins: 50, done: 3, goal: 3, unit: 'episodes', icon: Timer, tone: 'violet' },
  { id: 'check-in', title: 'Check in 7 days in a row', coins: 120, done: 5, goal: 7, unit: 'days', icon: CalendarCheck, tone: 'teal' },
  { id: 'rate', title: 'Rate a story', coins: 20, done: 1, goal: 1, unit: 'rating', icon: Star, tone: 'plain' },
  { id: 'invite', title: 'Invite a friend', coins: 200, done: 0, goal: 1, unit: 'friend', icon: UserPlus, tone: 'plain' },
];

/** The coin balance, the daily bonus and the reward tasks with their claim action. */
export default function Rewards() {
  useHostBack();
  return (
    <main class="media-page">
      <div class="media-bonus">
        <span class="media-bonus__text">
          <strong>Daily bonus</strong>
          <span class="media-promo__chip">Up to 200 coins</span>
        </span>
        <Sparkles class="media-bonus__art" size={84} stroke-width={1.3} aria-hidden="true" />
      </div>
      <div class="media-balance">
        <span class="media-balance__label">Your balance</span>
        <span class="media-balance__value">
          <Coins size={30} aria-hidden="true" />
          {coins()}
        </span>
        <a class="media-balance__top-up" href={href('plans')}>
          Top up <ChevronRight size={18} aria-hidden="true" />
        </a>
      </div>
      <h2 class="media-subtitle">Tasks</h2>
      <div class="media-rewards">
        <For each={REWARDS}>{(reward) => <RewardCard reward={reward} claimed={claimed().includes(reward.id)} onClaim={() => claimReward(reward.id, reward.coins)} />}</For>
      </div>
    </main>
  );
}
