// The ports of the landing builder: the model, the renderer, the templates, the asset source, the
// copy rules and the publish of the landings. `registerBuilder` binds each one that a module gives;
// a project or a test binds its own before boot to replace one.
import type { Db } from '@launchwrighthq/db';
import { type Actor, token } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import type { BuilderStep, BuildLocaleWords, BuildMoment, PartnerRow } from '../schema.mts';

/** The content target of a landing. */
export interface BuildSubject {
  kind: string;
  key: string;
}

/** A landing template as the builder reads it. */
export interface BuilderTemplate {
  readonly name: string;
  readonly label: string;
  /** The middle steps that the template needs, of `moments`, `cuts`, `words` and `variants`, in any order. */
  readonly steps: readonly BuilderStep[];
  /** The beats of a page. Default 3. */
  readonly beats?: number;
  /** The renderer templates of a cut: `still` always, `loop` when the page plays a clip. Absent: the asset source names them. */
  readonly cut?: { still: string; loop?: string };
  /** The most characters of a hook line, a beat title and a beat line. */
  readonly words?: { hook: number; title: number; line: number };
}

/** One part of an item, such as a chapter or an episode: its length and its text by second. */
export interface AssetPart {
  number: number;
  seconds: number;
  lines: Array<{ at: number; text: string }>;
}

/** What the builder reads of the asset source of a content target. */
export interface BuilderAssets {
  title: string;
  description: string;
  /** The language of the text of the item. */
  locale: string;
  parts: AssetPart[];
  /** The languages that a cut can show beside the language of the item, such as a dub. */
  cutLocales?: string[];
  /** The renderer templates that cut this item, for a landing template that names none. */
  cut?: { still: string; loop?: string };
}

/** The usage of one model call. An absent count is absent. */
export interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface ModelAsk {
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  schema: { name: string; schema: Record<string, unknown> };
  maxTokens?: number;
}

export interface ModelAnswer {
  text: string;
  json?: unknown;
  usage: ModelUsage;
  model: string;
  route: { driver: string; model: string };
}

/** The model of the builder. `LlmManager` of `llm` fits it. */
export interface BuilderModel {
  chat(task: string, ask: ModelAsk, opts: { tenant?: string; actor?: string; jobId?: string }): Promise<ModelAnswer>;
}

/** The renderer of the cuts. `RendererService` of `renderer` fits it: a cut drawn once per content hash. */
export interface BuilderCutter {
  renderToStorage(id: string, props: unknown, opts: { locale?: string; format?: 'png' | 'jpeg' | 'webp' | 'mp4' | 'webm' | 'gif' }): Promise<{ key: string; contentType: string; bytes?: Uint8Array }>;
}

/** A copy rule of the product: a problem with a text, or null when the text keeps the rule. */
export interface CopyRule {
  readonly name: string;
  readonly label: string;
  check(locale: string, text: string): string | null;
}

/** One moment of a published page with its files, by language (`''` for the language of the item). */
export interface PageMoment extends BuildMoment {
  role: 'hero' | 'beat' | 'rail';
  files: Record<string, { still: string; loop: string | null }>;
}

/** What a build gives the landings at publish. */
export interface BuildContent {
  beats: Array<{ number: number; summary: string }>;
  moments: PageMoment[];
  variants: Array<{ id: string; media: 'clip' | 'still'; words: Record<string, BuildLocaleWords> }>;
}

export interface BuilderPublish {
  partner: PartnerRow;
  landingId: string;
  generation: number;
  subject: BuildSubject;
  template: string;
  visibility: 'private' | 'public';
  content: BuildContent;
  actor: Actor;
}

/** What the publish of the landings answered. A public landing waits for a request. */
export interface PublishOutcome {
  landingId: string;
  generation: number;
  state: string;
  requestId?: string | null;
}

/** A landing as a new build reads it. `generation` is the generation that a new build of it writes. */
export interface BuildableLanding {
  id: string;
  subject: BuildSubject;
  template: string;
  generation: number;
}

/** The landings that the builder makes, reads and publishes. Each call runs in the transaction of the builder. */
export interface BuilderLandings {
  /** A new draft landing of the partner. It refuses a template that does not take the item. */
  create(tx: Db, input: { partner: PartnerRow; subject: BuildSubject; template: string; actor: Actor }): Promise<BuildableLanding>;
  /** A landing of the partner, or null. */
  find(tx: Db, partner: PartnerRow, landingId: string): Promise<BuildableLanding | null>;
  publish(tx: Db, input: BuilderPublish): Promise<PublishOutcome>;
}

/** The templates that a partner may build on. A `NamedRegistry` fits it. */
export interface BuilderTemplates {
  find(name: string): BuilderTemplate | undefined;
  list(): BuilderTemplate[];
}

/** The asset source of a content target, or null when the item has none. */
export type BuilderAssetSource = (ctx: { db: Db; tenantId: string }, subject: BuildSubject) => Promise<BuilderAssets | null>;

/** The cost in US dollars of one call, or null when the model has no price. */
export type BuilderPrice = (driver: string, model: string, usage: ModelUsage) => Promise<number | null>;

export const BUILDER_MODEL = token<BuilderModel>('partners.builder.model');
export const BUILDER_CUTTER = token<BuilderCutter>('partners.builder.cutter');
export const BUILDER_LANDINGS = token<BuilderLandings>('partners.builder.landings');
export const BUILDER_TEMPLATES = token<BuilderTemplates>('partners.builder.templates');
export const BUILDER_ASSETS = token<BuilderAssetSource>('partners.builder.assets');
export const BUILDER_PRICE = token<BuilderPrice>('partners.builder.price');
/** The copy rules of the product. The words of every language keep each rule. */
export const BUILDER_COPY_RULES = token<NamedRegistry<CopyRule>>('partners.builder.copy-rules');
