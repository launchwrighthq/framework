/**
 * @launchwrighthq/ai-media: the contract types of the ai-media drivers, for TS callers.
 *
 * The drivers run in Python (`launchwright-ai-media`). The field names here are those of the
 * Python dataclasses, so the JSON of a Python result (`dataclasses.asdict`) has these types
 * with no mapping. `tests/fixtures/wire/*.json` holds such results; tests on both sides read them.
 */

import type { AiMediaKind } from './config.mts';

export { AI_MEDIA_KINDS, type AiMediaConfig, type AiMediaKind, aiMediaConfig } from './config.mts';
export { aiMediaProvider } from './provider.mts';
export { AI_MEDIA_CONFIG } from './tokens.mts';

/** The contract version of each driver kind (`<KIND>_SPEC_VERSION` in Python). */
export const AI_MEDIA_SPEC_VERSIONS = {
  ffmpeg: '1',
  stt: '1',
  tts: '1',
  image: '1',
  image_edit: '1',
  video: '1',
  talking: '1',
  guard: '1',
  likeness: '1',
} as const;

/** The capabilities that a driver of each kind can name. */
export interface AiMediaCapabilities {
  ffmpeg: 'copyCut';
  stt: 'words' | 'speakers';
  tts: 'clone';
  image: 'seed' | 'negativePrompt';
  image_edit: 'seed' | 'mask';
  video: 'seed' | 'imageToVideo';
  talking: 'seed' | 'prompt';
  guard: 'text' | 'image';
  likeness: 'face' | 'voice';
}

/** The driver names of each kind in launchwright-ai-media. A project can add more in Python. */
export interface AiMediaDriverNames {
  ffmpeg: 'ffmpeg' | 'fake';
  stt: 'faster-whisper' | 'whisperx' | 'openai-compatible' | 'fake';
  tts: 'openai-compatible' | 'elevenlabs' | 'fake';
  image: 'diffusers' | 'comfyui' | 'openai-compatible' | 'gemini' | 'fake';
  image_edit: 'comfyui' | 'openai-compatible' | 'gemini' | 'fake';
  video: 'comfyui' | 'fake';
  talking: 'comfyui' | 'fake';
  guard: 'openai-compatible' | 'local-classifier' | 'fake';
  likeness: 'insightface' | 'adaface' | 'fake';
}

// ffmpeg

export type StreamKind = 'video' | 'audio' | 'subtitle' | 'data';

/** One stream of a media file. */
export interface StreamInfo {
  index: number;
  kind: StreamKind;
  codec: string;
  duration: number | null;
  bit_rate: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  frames: number | null;
  sample_rate: number | null;
  channels: number | null;
  language: string | null;
}

/** What ffprobe knows about a media file. `duration` is in seconds. */
export interface MediaInfo {
  path: string;
  format: string;
  duration: number;
  size: number | null;
  bit_rate: number | null;
  streams: StreamInfo[];
}

/** The codecs and quality of an encode. `video_codec: null` drops the video stream. */
export interface Preset {
  name: string;
  video_codec: string | null;
  crf: number | null;
  speed: string | null;
  pix_fmt: string | null;
  audio_codec: string | null;
  audio_bitrate: string | null;
  max_height: number | null;
  extra: string[];
}

/** The names of the presets that every ffmpeg driver knows. */
export type PresetName = 'h264' | 'h264-720p' | 'h265' | 'aac' | 'mp3' | 'wav16k';

/** One input of `mix`: the audio of a file, with a gain and a start delay in seconds. */
export interface Track {
  path: string;
  volume: number;
  delay: number;
}

/** How far a run is. `time` and `total` are seconds of output. `done` marks the last one. */
export interface Progress {
  time: number;
  total: number | null;
  frame: number | null;
  speed: number | null;
  done: boolean;
}

/** ffmpeg and ffprobe. An output file appears only when the run succeeds. */
export interface FfmpegDriver {
  probe(path: string): MediaInfo;
  encode(src: string, dst: string, preset: PresetName | Preset, onProgress?: (p: Progress) => void): void;
  cut(src: string, dst: string, start: number, end: number, copy?: boolean, onProgress?: (p: Progress) => void): void;
  mix(tracks: Track[], dst: string, onProgress?: (p: Progress) => void): void;
}

// stt

/** One word. Times are seconds from the start of the audio. */
export interface Word {
  text: string;
  start: number;
  end: number;
  probability: number | null;
  speaker: string | null;
}

/** One segment of speech. `words` is empty unless the call asked for words. */
export interface Segment {
  id: number;
  start: number;
  end: number;
  text: string;
  speaker: string | null;
  words: Word[];
  avg_logprob: number | null;
  no_speech_prob: number | null;
}

/** The text of the audio. `words` and `speakers` are null when the call did not get them. */
export interface Transcript {
  text: string;
  language: string;
  duration: number | null;
  segments: Segment[];
  words: Word[] | null;
  speakers: string[] | null;
}

/** The params of a transcription. `model` replaces the model of the driver config. */
export interface TranscribeParams {
  language?: string;
  model?: string;
  words?: boolean;
  options?: Record<string, unknown>;
}

/** Speech to text. `audio` is a file path or the audio bytes. */
export interface SttDriver {
  transcribe(audio: string | Uint8Array, params?: TranscribeParams): Transcript;
}

// tts

export type AudioFormat = 'mp3' | 'wav' | 'opus' | 'flac' | 'pcm';

/** The params of a synthesis. `voice` is a voice id of the engine. */
export interface SynthesizeParams {
  voice: string;
  language: string;
  model?: string;
  audio_format?: AudioFormat;
  options?: Record<string, unknown>;
}

/** Text to speech. The result is the audio file. `cloneVoice` needs the capability `clone`. */
export interface TtsDriver {
  synthesize(text: string, params: SynthesizeParams): Uint8Array;
  cloneVoice(name: string, samples: Array<string | Uint8Array>, description?: string): string;
}

// image and video

/** The params of one image. `null` keeps the value of the model or the graph. */
export interface ImageParams {
  width: number;
  height: number;
  steps: number | null;
  seed: number | null;
  guidance: number | null;
  negative_prompt: string | null;
  model: string | null;
  extra: Record<string, unknown>;
}

/** Text to image. The result is a PNG file. */
export interface ImageDriver {
  generate(prompt: string, params?: Partial<ImageParams>): Uint8Array;
}

/** The params of one video. `image` is the first frame (PNG or JPEG bytes). */
export interface VideoParams {
  width: number;
  height: number;
  frames: number;
  fps: number;
  steps: number | null;
  seed: number | null;
  guidance: number | null;
  negative_prompt: string | null;
  model: string | null;
  image: Uint8Array | null;
  extra: Record<string, unknown>;
}

/** Text (and image) to video. The result is an MP4 file. */
export interface VideoDriver {
  generate(prompt: string, params?: Partial<VideoParams>): Uint8Array;
}

/** The params of one image edit. `strength` is from 0 (keep the source) to 1. `mask` is a PNG. */
export interface ImageEditParams {
  steps: number | null;
  seed: number | null;
  guidance: number | null;
  strength: number | null;
  negative_prompt: string | null;
  model: string | null;
  mask: Uint8Array | null;
  extra: Record<string, unknown>;
}

/** Image and instruction to image. The result is a PNG file. */
export interface ImageEditDriver {
  edit(image: string | Uint8Array, prompt: string, params?: Partial<ImageEditParams>): Uint8Array;
}

/** The params of one talking video. The length follows the audio clip. */
export interface TalkingParams {
  width: number;
  height: number;
  fps: number;
  steps: number | null;
  seed: number | null;
  prompt: string | null;
  model: string | null;
  extra: Record<string, unknown>;
}

/** Portrait and speech to video. The result is an MP4 file. */
export interface TalkingDriver {
  animate(portrait: string | Uint8Array, audio: string | Uint8Array, params?: Partial<TalkingParams>): Uint8Array;
}

// guard

/** The result of a content check. `categories` names each category that blocked the content. */
export interface Verdict {
  allowed: boolean;
  categories: string[];
  scores: Record<string, number>;
  reason: string | null;
}

/** A content guard. A string is a text and bytes are an image. */
export interface GuardDriver {
  check(content: string | Uint8Array, model?: string): Verdict;
}

// likeness

/** The result of a likeness comparison. `match` is `score >= threshold`; the score is from 0 to 1. */
export interface Likeness {
  modality: 'face' | 'voice';
  score: number;
  threshold: number;
  match: boolean;
  reference_count: number;
  candidate_count: number;
}

/** Compares a candidate with a reference. Bytes or a file path. */
export interface LikenessDriver {
  compare(reference: string | Uint8Array, candidate: string | Uint8Array, modality?: 'face' | 'voice', threshold?: number): Likeness;
}

// model table

/** One role of the model table, as `ModelTable` gives it in Python. */
export interface ModelChoice {
  kind: Exclude<AiMediaKind, 'ffmpeg' | 'likeness'>;
  role: string;
  driver: string;
  model: string | null;
  languages: string[];
  options: Record<string, unknown>;
}

/** The error codes that the ai-media drivers raise (`LaunchwrightError.code`). */
export type AiMediaErrorCode =
  | 'ai-media.capability.missing'
  | 'ai-media.likeness.no_subject'
  | 'ai-media.input.not_found'
  | 'ai-media.input.empty'
  | 'ai-media.input.invalid'
  | 'ai-media.output.invalid'
  | 'ai-media.params.invalid'
  | 'ai-media.extra.missing'
  | 'ai-media.kind.unconfigured'
  | 'ai-media.model.unknown'
  | 'ai-media.models.invalid'
  | 'ai-media.http.failed'
  | 'ai-media.http.status'
  | 'ai-media.http.body'
  | 'ai-media.ledger.extra'
  | 'ai-media.ffmpeg.failed'
  | 'ai-media.ffmpeg.tool_missing'
  | 'ai-media.ffmpeg.preset'
  | 'ai-media.ffmpeg.range'
  | 'ai-media.ffmpeg.tracks'
  | 'ai-media.tts.format'
  | 'ai-media.tts.no_engine'
  | 'ai-media.comfyui.binding'
  | 'ai-media.comfyui.rejected'
  | 'ai-media.comfyui.failed'
  | 'ai-media.comfyui.timeout'
  | 'ai-media.served.unknown'
  | 'ai-media.served.spawn'
  | 'ai-media.served.running'
  | 'ai-media.served.exited'
  | 'ai-media.served.timeout';
