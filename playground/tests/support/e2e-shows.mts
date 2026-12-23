// A content target with more items than one page of the target picker: the radio shows of the e2e
// app server. The podcast product has three episodes, so only a search of these shows reaches an
// item past the first page.
import { type Provider, provider } from '@launchwrighthq/kernel';
import { CONTENT_TARGETS, type ContentTarget } from '@launchwrighthq/partners';

/** The shows in the order of the picker. Its first page has 20. */
export const SHOWS = Array.from({ length: 40 }, (_, i) => ({ key: `show-${i + 1}`, title: `Radio show ${i + 1}`, art: null }));

const showTarget: ContentTarget = {
  name: 'radio_show',
  label: 'Radio show',
  search: async (_ctx, q, limit) => SHOWS.filter((s) => s.title.toLowerCase().includes(q.toLowerCase())).slice(0, limit),
  describe: async (_ctx, key) => SHOWS.find((s) => s.key === key) ?? null,
};

/** Registers the radio shows beside the episodes of the product. */
export const radioShows: Provider = provider({
  name: 'test-radio-shows',
  requires: ['partners'],
  register: (app) => void app.get(CONTENT_TARGETS).register(showTarget),
});
