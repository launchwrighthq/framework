// `/partner_add`: three screens, owner, slug and name. Each screen checks the form of its answer;
// the finish checks the owner and the slug against the database, creates the partner and gives
// the welcome message, with a 4 h sign-in link, for the operator to forward.
import { HttpError } from '@launchwrighthq/http';
import { defineWizard, type TgActor, type WizardDef, type WizardEvent, type WizardStep, type WizardView } from '@launchwrighthq/telegram';
import { telegramHandle } from '../../services/accounts.mts';
import { PARTNER_NAME_MAX, SLUG } from '../../services/partners.mts';
import type { BotDeps } from './deps.mts';
import { welcomeText } from './texts.mts';

export const ADD_WIZARD = 'partner_add';

export interface AddState {
  step: 'owner' | 'slug' | 'name';
  tenantId: string;
  botId: number;
  owner?: string;
  slug?: string;
  name?: string;
  /** The refusal of the last answer, shown over the prompt. */
  error?: string;
}

/** What `/partner_add` passes to the wizard. */
export interface AddInput {
  tenantId: string;
  botId: number;
}

const ACCOUNT = /^([0-9a-f-]{36}|[^\s@]+@[^\s@]+\.[^\s@]+|[1-9][0-9]{0,19})$/i;

const PROMPTS: Record<AddState['step'], string> = {
  owner: 'Who owns this partner? Send their user id, their email, their @username or their numeric Telegram id.',
  slug: 'Which slug? It never changes. Use 2 to 31 lower case letters, digits or -, for example adnet.',
  name: `What is the partner called? Up to ${PARTNER_NAME_MAX} characters. Operators and the partner see it, and it can change later.`,
};

function reduce(state: AddState, event: WizardEvent): WizardStep<AddState> {
  if (event.type !== 'text') return { state };
  const text = event.text.trim();
  const rest: AddState = { ...state };
  delete rest.error;
  if (state.step === 'owner') {
    if (!ACCOUNT.test(text) && telegramHandle(text) === null) return { state: { ...rest, error: `${text} is not a user id, an email, a Telegram username or a Telegram id.` } };
    return { state: { ...rest, step: 'slug', owner: text } };
  }
  if (state.step === 'slug') {
    if (!SLUG.test(text)) return { state: { ...rest, error: 'Use 2 to 31 lower case letters, digits or -, a letter or a digit first.' } };
    return { state: { ...rest, step: 'name', slug: text } };
  }
  if (text.length < 1 || text.length > PARTNER_NAME_MAX) return { state: { ...rest, error: `The name has 1 to ${PARTNER_NAME_MAX} characters.` } };
  return { done: { ...rest, name: text } };
}

function render(state: AddState): WizardView {
  const head = `New partner, step ${['owner', 'slug', 'name'].indexOf(state.step) + 1} of 3`;
  return { text: [head, ...(state.error !== undefined ? [state.error] : []), PROMPTS[state.step]].join('\n\n'), back: state.step !== 'owner' };
}

/** The wizard of `/partner_add`. A refusal of the database at the finish is the answer of the wizard. */
export function addWizard(deps: BotDeps): WizardDef<AddState> {
  return defineWizard<AddState>({
    id: ADD_WIZARD,
    access: { permission: 'partners.write' },
    start: (input, _actor) => ({ step: 'owner', ...(input as AddInput) }),
    reduce,
    render,
    async finish(state: AddState, actor: TgActor) {
      try {
        const operator = await deps.operator(state.tenantId, state.botId, actor.userId);
        const owner = await deps.accounts().resolve(state.tenantId, state.owner ?? '', { handle: (h) => deps.handle(state.tenantId, state.botId, h) });
        const partner = await deps.partners().create({ tenantId: state.tenantId, ownerId: owner.userId, slug: state.slug ?? '', name: state.name ?? '' }, operator);
        const link = await deps.signIn().welcome(partner, operator.userId);
        const person = (await deps.partners().people(partner.tenantId, [partner.ownerId])).get(partner.ownerId);
        return welcomeText({ name: partner.name, slug: partner.slug, userId: partner.ownerId, email: person?.email ?? null, link });
      } catch (err) {
        if (err instanceof HttpError) return `Not created: ${err.message}`;
        throw err;
      }
    },
  });
}
