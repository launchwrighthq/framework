import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type Likeness,
  type MediaInfo,
  type Segment,
  type StreamInfo,
  type Transcript,
  type Verdict,
  type Word,
} from '../../src/index.mts';

const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');

// Each map lists every key of a type: `satisfies` fails the typecheck on a missing or extra key.
const transcriptKeys = { text: 1, language: 1, duration: 1, segments: 1, words: 1, speakers: 1 } satisfies Record<
  keyof Transcript,
  1
>;
const segmentKeys = {
  id: 1,
  start: 1,
  end: 1,
  text: 1,
  speaker: 1,
  words: 1,
  avg_logprob: 1,
  no_speech_prob: 1,
} satisfies Record<keyof Segment, 1>;
const wordKeys = { text: 1, start: 1, end: 1, probability: 1, speaker: 1 } satisfies Record<keyof Word, 1>;
const mediaKeys = { path: 1, format: 1, duration: 1, size: 1, bit_rate: 1, streams: 1 } satisfies Record<
  keyof MediaInfo,
  1
>;
const streamKeys = {
  index: 1,
  kind: 1,
  codec: 1,
  duration: 1,
  bit_rate: 1,
  width: 1,
  height: 1,
  fps: 1,
  frames: 1,
  sample_rate: 1,
  channels: 1,
  language: 1,
} satisfies Record<keyof StreamInfo, 1>;
const verdictKeys = { allowed: 1, categories: 1, scores: 1, reason: 1 } satisfies Record<keyof Verdict, 1>;

const likenessKeys = {
  modality: 1,
  score: 1,
  threshold: 1,
  match: 1,
  reference_count: 1,
  candidate_count: 1,
} satisfies Record<keyof Likeness, 1>;

const keys = (o: object) => Object.keys(o).sort();

async function wire<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(join(FIXTURES, 'wire', `${name}.json`), 'utf8')) as T;
}

describe('the TS types match the JSON of the Python results', () => {
  it('gives every key of Transcript, Segment and Word', async () => {
    const t = await wire<Transcript>('transcript');
    expect(keys(t)).toEqual(keys(transcriptKeys));
    const segment = t.segments[0] as Segment;
    expect(keys(segment)).toEqual(keys(segmentKeys));
    expect(keys(segment.words[0] as Word)).toEqual(keys(wordKeys));
    expect(t.speakers).toEqual(['SPEAKER_00', 'SPEAKER_01']);
  });

  it('gives every key of MediaInfo and StreamInfo', async () => {
    const info = await wire<MediaInfo>('media-info');
    expect(keys(info)).toEqual(keys(mediaKeys));
    expect(keys(info.streams[0] as StreamInfo)).toEqual(keys(streamKeys));
    expect(info.streams.map((s) => s.kind)).toEqual(['video', 'audio']);
  });

  it('gives every key of a Verdict', async () => {
    const verdict = await wire<Verdict>('verdict');
    expect(keys(verdict)).toEqual(keys(verdictKeys));
    expect(verdict.allowed).toBe(false);
  });

  it('gives every key of a Likeness', async () => {
    const likeness = await wire<Likeness>('likeness');
    expect(keys(likeness)).toEqual(keys(likenessKeys));
    expect(likeness.match).toBe(likeness.score >= likeness.threshold);
  });
});
