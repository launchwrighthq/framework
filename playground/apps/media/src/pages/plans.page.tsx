/** @jsxImportSource solid-js */
import { head as defineHead } from '@launchwrighthq/client/solid';
import { Button } from '@launchwrighthq/ui/solid';
import Wallet from 'lucide-solid/icons/wallet';
import { createSignal, Show } from 'solid-js';
import { GemArt } from '../components/art.tsx';
import { useHostBack } from '../components/host-back.tsx';
import { money, type Plan, PlanPicker } from '../components/plan-picker.tsx';

export const head = defineHead(() => ({ title: 'Plans' }));

const PLANS: readonly Plan[] = [
  { id: 'week', name: 'Plus 7 days', cents: 499, days: 7 },
  { id: 'month', name: 'Plus 30 days', cents: 999, days: 30 },
  { id: 'year', name: 'Plus 365 days', cents: 4999, days: 365 },
];

/** The plan picker, the pay action and its confirmation. The checkout of a product goes in `pay`. */
export default function Plans() {
  useHostBack();
  const [choice, setChoice] = createSignal('month');
  const [paid, setPaid] = createSignal<Plan | undefined>();
  const plan = () => PLANS.find((p) => p.id === choice()) as Plan;
  const pay = () => setPaid(plan());
  return (
    <main class="media-page media-plans-page">
      <div class="media-plans-page__hero">
        <GemArt />
        <div>
          <h1>Become Plus</h1>
          <p>Every story, every episode, no ads.</p>
        </div>
      </div>
      <PlanPicker plans={PLANS} value={choice()} onChange={setChoice} />
      <Button class="media-button media-button--gold" onClick={pay}>
        Subscribe for {money(plan().cents)}
      </Button>
      <p class="media-fine">
        Renews every {plan().days} days. Cancel anytime.
      </p>
      <Button class="media-button media-button--dark" variant="secondary" onClick={pay}>
        <Wallet size={18} aria-hidden="true" />
        Pay with a wallet
      </Button>
      <Show when={paid()}>{(p) => <p class="media-confirm" role="status">{p().name} is active. Every episode is open to you.</p>}</Show>
    </main>
  );
}
