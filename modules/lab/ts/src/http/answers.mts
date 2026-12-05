// The answer routes of every type: the person's answers and the results, a new answer, the items
// of a `review`, and the media of a blind side, which loads by side so the URL hides the variant.
import { PERSON_RE } from '../services/answer.mts';
import { type AnswerSubject, answersView, shownAnswer, writeAnswer } from '../services/answers.mts';
import { readServedFile } from '../services/files.mts';
import { reviewItems, sideFile } from '../services/review-items.mts';
import { httpError, json, type LabContext, type LabRequest, type Route } from './route.mts';

async function subjectOf(ctx: LabContext, slug: string): Promise<AnswerSubject> {
  const experiment = await ctx.services.readExperiment(ctx.root, slug);
  const { type } = experiment;
  if (experiment.fault !== undefined || type === null) throw httpError(409, 'lab.experiment.fault', `lab/${slug} has a bad meta.json: ${experiment.fault ?? 'no type'}. Run lw lab check.`);
  return { ...experiment, type };
}

/** The `person` query value: undefined when absent, a 400 refusal when it is not a person name. */
function personOf(req: LabRequest): string | undefined {
  const person = req.query.get('person') ?? undefined;
  if (person !== undefined && !PERSON_RE.test(person)) throw httpError(400, 'lab.answer.person', 'person is letters, digits, _ and -, 40 at most, and starts with a letter or digit.');
  return person;
}

export const answerRoutes: Route[] = [
  {
    method: 'GET',
    path: ['api', 'experiments', ':slug', 'answers'],
    handle: async (ctx, req, { slug = '' }) => json(await answersView(ctx.root, await subjectOf(ctx, slug), personOf(req))),
  },
  {
    method: 'POST',
    path: ['api', 'experiments', ':slug', 'answers'],
    async handle(ctx, req, { slug = '' }) {
      const subject = await subjectOf(ctx, slug);
      return json({ answer: await shownAnswer(ctx.root, subject, await writeAnswer(ctx.root, subject, await req.body())) });
    },
  },
  {
    method: 'GET',
    path: ['api', 'experiments', ':slug', 'items'],
    async handle(ctx, req, { slug = '' }) {
      const subject = await subjectOf(ctx, slug);
      if (subject.type !== 'review') throw httpError(400, 'lab.review.type', `lab/${slug} is a ${subject.type} experiment. Only a review has items.`);
      return json({ items: await reviewItems(ctx.root, subject, personOf(req)) });
    },
  },
  {
    method: 'GET',
    path: ['api', 'experiments', ':slug', 'media', ':item', ':side'],
    async handle(ctx, req, { slug = '', item = '', side = '' }) {
      const rel = await sideFile(ctx.root, await subjectOf(ctx, slug), item, side, personOf(req));
      const file = await readServedFile(ctx.root, ctx.config.serve, rel);
      return { status: 200, type: file.type, body: file.body };
    },
  },
];
