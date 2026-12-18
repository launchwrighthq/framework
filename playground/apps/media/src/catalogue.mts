// The sample catalogue of the template: invented stories with generated art. A product replaces
// this module with its own content API.
import type { ArtSpec } from './art/poster.mts';

export const GENRES = ['Slice of life', 'Mystery', 'Romance', 'Sci-fi', 'Comedy', 'Thriller', 'Fantasy', 'Documentary'] as const;
export type Genre = (typeof GENRES)[number];

export type Period = 'daily' | 'weekly' | 'monthly';

export interface Story {
  id: string;
  title: string;
  genres: readonly Genre[];
  /** Mood words after the genres on the detail screen. */
  moods: readonly string[];
  episodes: number;
  views: number;
  likes: number;
  saves: number;
  synopsis: string;
  /** A marker on the poster. */
  badge?: 'new' | 'hot';
  /** The views of each period, for the ranking. */
  trend: Readonly<Record<Period, number>>;
  art: ArtSpec;
}

type Seed = Omit<Story, 'trend' | 'saves' | 'likes'> & { pace: number };

const SEEDS: Seed[] = [
  { id: 'northern-lights', title: 'Northern Lights', genres: ['Slice of life', 'Romance'], moods: ['Slow burn', 'Winter', 'Second chances'], episodes: 24, views: 1_240_000, pace: 1.4, badge: 'hot', synopsis: 'A radio host returns to her island town for one winter. The station is about to close, and the only person who can save it is the engineer she left without a word ten years ago. Every night the lights in the sky bring a new caller with a story she needs to hear.', art: { motif: 'aurora', colors: ['#06143a', '#0b3b4a', '#5ef2c2'], seed: 11 } },
  { id: 'quiet-harbor', title: 'The Quiet Harbor', genres: ['Mystery', 'Slice of life'], moods: ['Coastal', 'Family secrets'], episodes: 18, views: 986_000, pace: 1.2, badge: 'hot', synopsis: 'When the harbor master vanishes on a calm night, his daughter takes his place and finds a logbook that names every boat that never came back. The town wants her to stop reading. She turns the next page.', art: { motif: 'harbor', colors: ['#0a1630', '#1d2f55', '#ffd9a0'], seed: 22 } },
  { id: 'paper-moons', title: 'Paper Moons', genres: ['Romance', 'Comedy'], moods: ['Feel good', 'Theatre'], episodes: 30, views: 744_000, pace: 0.9, synopsis: 'Two rival set designers must share one small workshop to build the moon for a city opera. Glue, deadlines and a cat named Tenor stand between them and opening night.', art: { motif: 'orbit', colors: ['#2a0b3d', '#5b1a5e', '#ffc4e1'], seed: 33 } },
  { id: 'glass-city', title: 'Glass City', genres: ['Sci-fi', 'Thriller'], moods: ['Near future', 'Heist'], episodes: 20, views: 1_510_000, pace: 1.8, badge: 'new', synopsis: 'In a city where every window is a screen, a repair technician sees a message that was meant for nobody. Now four strangers want the same broken pane, and only she knows how to read it.', art: { motif: 'city', colors: ['#040815', '#16284d', '#7fd4ff'], seed: 44 } },
  { id: 'salt-and-cedar', title: 'Salt and Cedar', genres: ['Slice of life'], moods: ['Food', 'Found family'], episodes: 16, views: 402_000, pace: 0.7, synopsis: 'A chef with no restaurant and a carpenter with no customers open a supper club in an empty boathouse. The first guest is a critic who has not eaten out in years.', art: { motif: 'waves', colors: ['#10232b', '#2c4a43', '#f4e1b0'], seed: 55 } },
  { id: 'last-lighthouse', title: 'The Last Lighthouse', genres: ['Mystery', 'Fantasy'], moods: ['Folklore', 'Storms'], episodes: 22, views: 865_000, pace: 1.1, badge: 'new', synopsis: 'The keeper of the last working lighthouse on the coast keeps a promise to a ship that has not been seen for a century. Tonight its lights are on the horizon again.', art: { motif: 'harbor', colors: ['#1a0d2e', '#3b1d4a', '#ffe08a'], seed: 66 } },
  { id: 'hollow-pines', title: 'Hollow Pines', genres: ['Thriller', 'Mystery'], moods: ['Campfire', 'Small town'], episodes: 14, views: 690_000, pace: 1.3, synopsis: 'Six friends rent the same cabin every autumn. This year a seventh key is in the lock box, and nobody admits to having it.', art: { motif: 'forest', colors: ['#051a14', '#0d3b2c', '#e8f7c8'], seed: 77 } },
  { id: 'midnight-orchard', title: 'Midnight Orchard', genres: ['Fantasy', 'Romance'], moods: ['Magic', 'Seasons'], episodes: 26, views: 1_080_000, pace: 1.5, badge: 'hot', synopsis: 'Fruit from the old orchard grants one wish, but only if it is picked after midnight. A night gardener and a botanist race the frost to find out what the trees want in return.', art: { motif: 'forest', colors: ['#16071f', '#3a1240', '#ff9ac8'], seed: 88 } },
  { id: 'second-summer', title: 'Second Summer', genres: ['Comedy', 'Romance'], moods: ['Holiday', 'Reunion'], episodes: 12, views: 355_000, pace: 0.8, synopsis: 'Twenty years after the best summer of their lives, five camp friends return as counsellors. The kids are worse than they were, and so are the old feelings.', art: { motif: 'dunes', colors: ['#ff7a45', '#ffbf69', '#fff3c4'], seed: 99 } },
  { id: 'long-tide', title: 'The Long Tide', genres: ['Documentary'], moods: ['Nature', 'Oceans'], episodes: 8, views: 512_000, pace: 0.6, synopsis: 'A year on the tidal flats, told by the people who read the water for a living: fishers, rescuers and one very patient photographer.', art: { motif: 'waves', colors: ['#03213a', '#0a4b6e', '#9fe7ff'], seed: 111 } },
  { id: 'copper-skies', title: 'Copper Skies', genres: ['Sci-fi', 'Slice of life'], moods: ['Space', 'Frontier'], episodes: 20, views: 931_000, pace: 1.2, badge: 'new', synopsis: 'The first crew born on the mining station vote on whether to return to a planet none of them has seen. The vote is in seven days, and someone is changing the ballots.', art: { motif: 'dunes', colors: ['#2b0a05', '#8a2d0e', '#ffb36b'], seed: 122 } },
  { id: 'under-the-arches', title: 'Under the Arches', genres: ['Slice of life', 'Mystery'], moods: ['City', 'Music'], episodes: 18, views: 476_000, pace: 0.9, synopsis: 'A street violinist plays the same tune under the railway arches every evening. When a commuter recognises it from a recording that was never released, both their lives turn.', art: { motif: 'city', colors: ['#1a0f08', '#4a2a14', '#ffcf8a'], seed: 133 } },
  { id: 'signal-lost', title: 'Signal Lost', genres: ['Thriller', 'Sci-fi'], moods: ['Survival', 'Mountains'], episodes: 10, views: 1_320_000, pace: 1.7, badge: 'hot', synopsis: 'A research team loses contact with the valley below. Their last message from base camp is a question none of them sent.', art: { motif: 'grid', colors: ['#0d0221', '#2d0b4e', '#ff5ea8'], seed: 144 } },
  { id: 'winter-market', title: 'The Winter Market', genres: ['Comedy', 'Slice of life'], moods: ['Holiday', 'Cozy'], episodes: 16, views: 588_000, pace: 1.0, synopsis: 'The stall holders of a winter market have one month to save their square from a parking garage. Their plan involves a choir, a goat and a mayor who cannot say no to cake.', art: { motif: 'aurora', colors: ['#0b1b2e', '#203a5c', '#ffe2b8'], seed: 155 } },
  { id: 'field-notes', title: 'Field Notes', genres: ['Documentary'], moods: ['Science', 'Wildlife'], episodes: 6, views: 298_000, pace: 0.5, synopsis: 'Five young researchers spend a season counting what lives in one meadow. What they find changes the plans for the motorway next door.', art: { motif: 'forest', colors: ['#1b2a0a', '#3c5a17', '#f2ffb5'], seed: 166 } },
  { id: 'riverbend', title: 'Riverbend', genres: ['Romance', 'Slice of life'], moods: ['Rural', 'Slow burn'], episodes: 28, views: 822_000, pace: 1.0, synopsis: 'A ferry pilot and the engineer sent to build the bridge that will end her job must spend one summer on the same river.', art: { motif: 'waves', colors: ['#0e2a24', '#1f5a4a', '#ffe9a8'], seed: 177 } },
  { id: 'echo-valley', title: 'Echo Valley', genres: ['Fantasy', 'Mystery'], moods: ['Legends', 'Quest'], episodes: 24, views: 1_150_000, pace: 1.6, badge: 'new', synopsis: 'In a valley where every word comes back a day later, a shepherd hears a warning in his own voice that he has not said yet.', art: { motif: 'orbit', colors: ['#071a2b', '#123d5c', '#c4f0ff'], seed: 188 } },
  { id: 'starlight-diner', title: 'Starlight Diner', genres: ['Comedy'], moods: ['Night shift', 'Ensemble'], episodes: 20, views: 640_000, pace: 1.1, synopsis: 'The night crew of a roadside diner serves truckers, lost tourists and once a week a very polite visitor who pays in coins nobody can identify.', art: { motif: 'grid', colors: ['#1a0526', '#4a0d4f', '#ffd36e'], seed: 199 } },
];

function storyOf(seed: Seed): Story {
  const { pace, ...rest } = seed;
  return {
    ...rest,
    likes: Math.round(seed.views * 0.018),
    saves: Math.round(seed.views * 0.011),
    trend: { daily: Math.round(seed.views * 0.04 * pace), weekly: Math.round(seed.views * 0.22 * pace ** 0.5), monthly: seed.views },
  };
}

export const STORIES: readonly Story[] = SEEDS.map(storyOf);

/** The story of `id`, or the first story for an unknown id. */
export function storyById(id: string | undefined): Story {
  return STORIES.find((s) => s.id === id) ?? (STORIES[0] as Story);
}

/** The stories of `ids`, in that order. */
export function storiesOf(ids: readonly string[]): Story[] {
  return ids.flatMap((id) => STORIES.filter((s) => s.id === id));
}

/** The stories of `genre` whose title holds `query`, case ignored. `All` keeps every genre. */
export function browse(genre: Genre | 'All', query: string): Story[] {
  const q = query.trim().toLowerCase();
  return STORIES.filter((s) => (genre === 'All' || s.genres.includes(genre)) && s.title.toLowerCase().includes(q));
}

/** The stories by their views of `period`, most first. */
export function ranking(period: Period): Story[] {
  return [...STORIES].sort((a, b) => b.trend[period] - a.trend[period]);
}

export const FEATURED = storiesOf(['glass-city', 'northern-lights', 'midnight-orchard', 'signal-lost', 'echo-valley']);
export const NEW_RELEASES = STORIES.filter((s) => s.badge === 'new');
export const TRENDING = ranking('weekly').slice(0, 8);
export const PICKS = storiesOf(['quiet-harbor', 'paper-moons', 'hollow-pines', 'salt-and-cedar', 'riverbend', 'starlight-diner', 'long-tide']);

/** A count as people read it: 1.2M, 18K, 940. */
export function compact(n: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}
