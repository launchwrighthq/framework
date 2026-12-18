/** @jsxImportSource solid-js */
import Check from 'lucide-solid/icons/check';
import Coins from 'lucide-solid/icons/coins';
import { type JSX, Show } from 'solid-js';
import { Dynamic } from 'solid-js/web';

export interface Reward {
  id: string;
  title: string;
  coins: number;
  done: number;
  goal: number;
  /** The unit of the progress, such as `episodes`. */
  unit: string;
  icon: (props: { size?: number }) => JSX.Element;
  /** The look of the card: `violet`, `teal` or `plain`. */
  tone: 'violet' | 'teal' | 'plain';
}

export interface RewardCardProps {
  reward: Reward;
  claimed: boolean;
  onClaim: () => void;
}

/** A task with its coins, its progress and a claim button that opens at the goal. */
export function RewardCard(props: RewardCardProps) {
  const r = () => props.reward;
  const ready = () => r().done >= r().goal;
  return (
    <article class="media-reward" data-tone={r().tone} aria-label={r().title}>
      <div class="media-reward__body">
        <h3>{r().title}</h3>
        <span class="media-reward__coins">
          <Coins size={16} aria-hidden="true" />+{r().coins} coins
        </span>
        <span class="media-progress" role="progressbar" aria-valuemin={0} aria-valuemax={r().goal} aria-valuenow={r().done} aria-label={`${r().title} progress`}>
          <span style={{ width: `${Math.min(100, Math.round((r().done / r().goal) * 100))}%` }} />
        </span>
        <span class="media-reward__count">
          {Math.min(r().done, r().goal)} / {r().goal} {r().unit}
        </span>
      </div>
      <div class="media-reward__side">
        <span class="media-reward__icon" aria-hidden="true">
          <Dynamic component={r().icon} size={28} />
        </span>
        <Show
          when={!props.claimed}
          fallback={
            <span class="media-reward__claimed">
              <Check size={16} aria-hidden="true" /> Claimed
            </span>
          }
        >
          <button type="button" class="media-reward__claim" disabled={!ready()} onClick={() => props.onClaim()}>
            Claim
          </button>
        </Show>
      </div>
    </article>
  );
}
