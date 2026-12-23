// The catalogue of the postback fields: the name, the type and the meaning of each field. The setup
// guide, the postback step of the wizard and the input schema of the API read it, so the three say
// the same. Pure, with no server import: the console loads it in the browser.

/** The fields that a parameter can send. A fact that does not carry a field leaves its row out. */
export const POSTBACK_FIELDS = [
  'event',
  'partner',
  'sent_at',
  'link',
  'link_name',
  'user_id',
  'click_id',
  'goal',
  'amount',
  'currency',
  'payment_id',
  'first',
  'content',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'sub1',
  'sub2',
  'test',
] as const;
export type PostbackField = (typeof POSTBACK_FIELDS)[number];

export interface PostbackFieldDoc {
  type: 'text' | 'number' | 'flag' | 'time';
  meaning: string;
}

const linkParam = (name: string): PostbackFieldDoc => ({ type: 'text', meaning: `The ${name} parameter of the visit that brought the user.` });

export const POSTBACK_FIELD_DOCS: Readonly<Record<PostbackField, PostbackFieldDoc>> = {
  event: { type: 'text', meaning: 'The name of the event, such as user.registered.' },
  partner: { type: 'text', meaning: 'The short name of the partner.' },
  sent_at: { type: 'time', meaning: 'The time of this request, in UTC and ISO 8601.' },
  link: { type: 'number', meaning: 'The code of the link that brought the user, or the text default.' },
  link_name: { type: 'text', meaning: 'The name of the link that brought the user.' },
  user_id: { type: 'text', meaning: 'The id of the user in our app.' },
  click_id: { type: 'text', meaning: 'The click id that your tracker put on the link.' },
  goal: { type: 'number', meaning: 'The number of the goal. Only on a goal event.' },
  amount: { type: 'number', meaning: 'The amount of the payment in minor units: 1299 is 12.99 in a currency with cents.' },
  currency: { type: 'text', meaning: 'The currency of the amount, as an ISO 4217 code such as USD.' },
  payment_id: { type: 'text', meaning: 'The id of the payment. It is the same in the payment and in its refund.' },
  first: { type: 'flag', meaning: 'True for the first payment of the user. A GET sends 1 or 0.' },
  content: { type: 'text', meaning: 'The item that the user started or completed, as kind:key.' },
  utm_source: linkParam('utm_source'),
  utm_medium: linkParam('utm_medium'),
  utm_campaign: linkParam('utm_campaign'),
  utm_content: linkParam('utm_content'),
  utm_term: linkParam('utm_term'),
  sub1: linkParam('sub1'),
  sub2: linkParam('sub2'),
  test: { type: 'flag', meaning: 'True on a test send. Absent on every other request.' },
};

/** The catalogue entry of a field name, or null for a name that is not a field. */
export const fieldDoc = (name: string): PostbackFieldDoc | null => (Object.hasOwn(POSTBACK_FIELD_DOCS, name) ? POSTBACK_FIELD_DOCS[name as PostbackField] : null);

/** The catalogue as one text, for the description of an API input. */
export const fieldsText = (): string => POSTBACK_FIELDS.map((f) => `\`${f}\` (${POSTBACK_FIELD_DOCS[f].type}): ${POSTBACK_FIELD_DOCS[f].meaning}`).join(' ');
