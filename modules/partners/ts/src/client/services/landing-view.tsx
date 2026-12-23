/** @jsxImportSource react */
// The React view of a landing page of the template `generic`, from the answer of
// `GET /v1/landing/:slug`: the gate, hero, offer, proof, questions and closing blocks, the sticky bar
// and the offer sheet. It draws the blocks only; the app gives the frame and the theme. A button
// goes to the address of its door, with the hold of the offer, unless the app takes it with `onOpen`. A block of another kind
// draws through `blocks`, else nothing.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { doorWithHold, type LandingBlock, type LandingDoor, type LandingHold, type LandingPageAnswer, type LandingStepKind } from './landing-page.mts';

/** The words of the view. The app passes its own for another language. */
export interface LandingText {
  claim: string;
  claimOffer: string;
  notNow: string;
  heldFor: string;
  held: string;
  proof: string;
  questions: string;
  primary: Record<LandingDoor, string>;
  secondary: Record<LandingDoor, string>;
  gateTitle: string;
  gateBody: string;
  gatePass: string;
}

export const LANDING_TEXT: LandingText = {
  claim: 'Claim',
  claimOffer: 'Claim my offer',
  notNow: 'Not now',
  heldFor: 'Held for',
  held: 'Offer held',
  proof: 'Why people stay',
  questions: 'Questions',
  primary: { web: 'Start now', pwa: 'Install the app', telegram: 'Open in Telegram' },
  secondary: { web: 'Open on the web', pwa: 'Open the app', telegram: 'Open in Telegram' },
  gateTitle: 'This page has an age limit',
  gateBody: 'Continue only if you are old enough to see it.',
  gatePass: 'I am old enough',
};

export interface LandingViewProps {
  page: LandingPageAnswer;
  /** Opens a door with its address. Absent: the page goes to the address, in a new tab when `opensIn` is `new`. */
  onOpen?: (door: LandingDoor, url: string | null, button: 'primary' | 'secondary') => void;
  /** One step of the page funnel. The app posts it with `landingStep`. */
  onStep?: (kind: LandingStepKind) => void;
  /** Holds and claims the offer. The answer replaces the hold that the page shows. */
  onClaim?: () => Promise<LandingHold | undefined> | LandingHold | undefined;
  text?: Partial<LandingText>;
  /** The view of a block kind that `generic` does not have. */
  blocks?: Readonly<Record<string, (block: LandingBlock) => ReactNode>>;
  /** The time in milliseconds for the clock of a held offer. Default: the clock of the browser. */
  clock?: () => number;
}

type Item = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const items = (v: unknown): Item[] => (Array.isArray(v) ? v.filter((x): x is Item => typeof x === 'object' && x !== null) : []);

/** `23:59:41`, the time left until `endsAt`. */
export function timeLeft(endsAt: string, now: number): string {
  const s = Math.max(0, Math.floor((Date.parse(endsAt) - now) / 1000));
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** The clock of a held offer: it moves each second while the hold has an end. */
function useClock(endsAt: string | null, read: () => number): number {
  const [now, setNow] = useState(read);
  useEffect(() => {
    if (endsAt === null) return undefined;
    const timer = setInterval(() => setNow(read()), 1000);
    return () => clearInterval(timer);
  }, [endsAt, read]);
  return now;
}

/** Where `el` is against the screen: above it, on it, or below it. Without `IntersectionObserver`: on it. */
function usePlace(el: HTMLElement | null): 'above' | 'on' | 'below' {
  const [place, setPlace] = useState<'above' | 'on' | 'below'>('on');
  useEffect(() => {
    if (el === null || typeof IntersectionObserver === 'undefined') return undefined;
    const seen = new IntersectionObserver(([entry]) => {
      if (entry === undefined) return;
      setPlace(entry.isIntersecting ? 'on' : entry.boundingClientRect.top < 0 ? 'above' : 'below');
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [el]);
  return place;
}

function Media({ image, clip, alt, onPlay }: { image: string | null; clip: string | null; alt: string; onPlay?: () => void }): ReactNode {
  if (clip !== null) return <video className="lw-landing-media" src={clip} poster={image ?? undefined} muted loop playsInline autoPlay aria-label={alt} onPlay={onPlay} />;
  return image === null ? null : <img className="lw-landing-media" src={image} alt={alt} />;
}

interface Ctx {
  page: LandingPageAnswer;
  t: LandingText;
  hold: LandingHold | null;
  now: number;
  open: (button: 'primary' | 'secondary') => void;
  claim: () => void;
  step: (kind: LandingStepKind) => void;
}

function Doors({ ctx, label }: { ctx: Ctx; label?: string }): ReactNode {
  const second = ctx.page.secondary;
  return (
    <div className="lw-landing-doors">
      <button type="button" className="lw-landing-primary" onClick={() => ctx.open('primary')}>
        {label ?? ctx.t.primary[ctx.page.door]}
      </button>
      {second !== null ? (
        <button type="button" className="lw-landing-secondary" onClick={() => ctx.open('secondary')}>
          {ctx.t.secondary[second.door]}
        </button>
      ) : null}
    </div>
  );
}

function Hero({ block, ctx, mark }: { block: LandingBlock; ctx: Ctx; mark: (el: HTMLElement | null) => void }): ReactNode {
  const hook = Array.isArray(block.hook) ? block.hook.filter((l): l is string => typeof l === 'string') : [];
  const title = str(block.title) ?? ctx.page.subject.title;
  return (
    <section className="lw-landing-hero" aria-label={title}>
      <Media image={str(block.image)} clip={str(block.clip)} alt={title} onPlay={() => ctx.step('play')} />
      <p className="lw-landing-title">{title}</p>
      {str(block.description) !== null ? <p className="lw-landing-description">{str(block.description)}</p> : null}
      <h1 className="lw-landing-hook">
        {hook.map((line, i) => (
          <span key={i}>{line}</span>
        ))}
      </h1>
      <div ref={mark}>
        <Doors ctx={ctx} />
      </div>
    </section>
  );
}

function OfferCard({ ctx }: { ctx: Ctx }): ReactNode {
  const offer = ctx.page.offer;
  if (offer === null) return null;
  return (
    <section className="lw-landing-offer" aria-label={offer.label}>
      <p className="lw-landing-offer-label">{offer.label}</p>
      {ctx.hold?.endsAt != null ? <small>{`${ctx.t.heldFor} ${timeLeft(ctx.hold.endsAt, ctx.now)}`}</small> : null}
      {ctx.hold?.claimed === true ? null : (
        <button type="button" className="lw-landing-link" onClick={ctx.claim}>
          {ctx.t.claim}
        </button>
      )}
    </section>
  );
}

function Proof({ block, ctx }: { block: LandingBlock; ctx: Ctx }): ReactNode {
  const facts = typeof block.facts === 'object' && block.facts !== null ? Object.entries(block.facts as Item).filter((e): e is [string, string] => typeof e[1] === 'string') : [];
  return (
    <section className="lw-landing-proof" aria-label={ctx.t.proof}>
      <h2>{ctx.t.proof}</h2>
      {facts.length > 0 ? (
        <dl className="lw-landing-facts">
          {facts.map(([name, value]) => (
            <div key={name}>
              <dd>{value}</dd>
              <dt>{name}</dt>
            </div>
          ))}
        </dl>
      ) : null}
      <ol className="lw-landing-beats">
        {items(block.items).map((b, i) => (
          <li key={i}>
            <Media image={str(b.image)} clip={str(b.clip)} alt={str(b.title) ?? ''} onPlay={() => ctx.step('play')} />
            <h3>{str(b.title)}</h3>
            <p>{str(b.line)}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Questions({ block, ctx }: { block: LandingBlock; ctx: Ctx }): ReactNode {
  return (
    <section className="lw-landing-faq" aria-label={ctx.t.questions}>
      <h2>{ctx.t.questions}</h2>
      {items(block.items).map((q, i) => (
        <details key={i}>
          <summary>{str(q.q)}</summary>
          <p>{str(q.a)}</p>
        </details>
      ))}
    </section>
  );
}

function Closing({ block, ctx, mark }: { block: LandingBlock; ctx: Ctx; mark: (el: HTMLElement | null) => void }): ReactNode {
  return (
    <section className="lw-landing-closing" ref={mark} aria-label={str(block.title) ?? ctx.page.subject.title}>
      <Media image={str(block.image)} clip={null} alt={str(block.title) ?? ''} />
      <h2>{str(block.title)}</h2>
      {str(block.line) !== null ? <p>{str(block.line)}</p> : null}
      <Doors ctx={ctx} />
      {ctx.hold?.endsAt != null && ctx.page.offer !== null ? <small>{`${ctx.page.offer.label}: ${ctx.t.heldFor.toLowerCase()} ${timeLeft(ctx.hold.endsAt, ctx.now)}`}</small> : null}
    </section>
  );
}

/** The offer sheet: it rises after the delay of the placement, once per view. */
function OfferSheet({ ctx, onClose }: { ctx: Ctx; onClose: () => void }): ReactNode {
  const offer = ctx.page.offer;
  if (offer === null) return null;
  return (
    <div className="lw-landing-sheet" role="dialog" aria-modal="true" aria-label={offer.label}>
      <p className="lw-landing-offer-label">{offer.label}</p>
      <button
        type="button"
        className="lw-landing-primary"
        onClick={() => {
          ctx.claim();
          onClose();
        }}
      >
        {ctx.t.claimOffer}
      </button>
      <button type="button" className="lw-landing-link" onClick={onClose}>
        {ctx.t.notNow}
      </button>
    </div>
  );
}

function StickyBar({ ctx }: { ctx: Ctx }): ReactNode {
  return (
    <div className="lw-landing-sticky" role="region" aria-label="Sticky bar">
      {ctx.hold?.endsAt != null ? (
        <span>
          {ctx.t.held}
          <small>{timeLeft(ctx.hold.endsAt, ctx.now)}</small>
        </span>
      ) : null}
      <button type="button" className="lw-landing-primary" onClick={() => ctx.open('primary')}>
        {ctx.t.primary[ctx.page.door]}
      </button>
    </div>
  );
}

const DOOR_STEP: Partial<Record<LandingDoor, LandingStepKind>> = { telegram: 'tg', pwa: 'install' };

/** Sends the visitor to the address of a door. */
function go(url: string, newTab: boolean): void {
  if (newTab) window.open(url, '_blank', 'noopener');
  else window.location.assign(url);
}

/** The state of a page view: the steps sent once, the gate, the hold and the offer sheet. */
function usePageState(props: LandingViewProps) {
  const { page, onStep, onOpen, onClaim } = props;
  const sent = useRef(new Set<LandingStepKind>());
  const step = (kind: LandingStepKind): void => {
    if (sent.current.has(kind)) return;
    sent.current.add(kind);
    onStep?.(kind);
  };
  const [gated, setGated] = useState(page.gate !== null);
  const [hold, setHold] = useState<LandingHold | null>(page.offer?.hold ?? null);
  const [sheet, setSheet] = useState(false);
  const delay = page.offer === null || page.offer.hold?.claimed === true ? null : page.offer.delayS;
  useEffect(() => {
    if (gated) return undefined;
    step('view');
    if (delay === null) return undefined;
    const timer = setTimeout(() => {
      setSheet(true);
      step('offer_shown');
    }, delay * 1000);
    return () => clearTimeout(timer);
  }, [gated, delay]);
  const open = (button: 'primary' | 'secondary'): void => {
    const door = button === 'primary' ? page.door : (page.secondary?.door ?? page.door);
    const address = button === 'primary' ? page.cta : (page.secondary?.url ?? null);
    const url = address === null || hold === null ? address : doorWithHold(address, hold);
    step('cta');
    const extra = DOOR_STEP[door];
    if (extra !== undefined) step(extra);
    if (onOpen !== undefined) onOpen(door, url, button);
    else if (url !== null) go(url, door === 'web' && page.opensIn === 'new');
  };
  const claim = (): void => {
    void Promise.resolve(onClaim?.()).then((next) => {
      if (next !== undefined) setHold(next);
    });
  };
  const pass = (): void => {
    step('gate_pass');
    setGated(false);
  };
  return { step, gated, pass, hold, sheet, closeSheet: () => setSheet(false), open, claim };
}

/** One landing page of the template `generic`. */
export function LandingView(props: LandingViewProps): ReactNode {
  const { page } = props;
  const t: LandingText = { ...LANDING_TEXT, ...props.text };
  const s = usePageState(props);
  const now = useClock(s.hold?.endsAt ?? null, props.clock ?? Date.now);
  const [cta, setCta] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const ctaPlace = usePlace(cta);
  const endPlace = usePlace(end);
  const ctx: Ctx = { page, t, hold: s.hold, now, open: s.open, claim: s.claim, step: s.step };
  if (s.gated) {
    return (
      <div className="lw-landing" data-template={page.template}>
        <section className="lw-landing-gate" aria-label={t.gateTitle}>
          <h1>{t.gateTitle}</h1>
          <p>{t.gateBody}</p>
          <button type="button" className="lw-landing-primary" onClick={s.pass}>
            {t.gatePass}
          </button>
        </section>
      </div>
    );
  }
  const draw = (b: LandingBlock, i: number): ReactNode => {
    if (b.kind === 'hero') return <Hero key={i} block={b} ctx={ctx} mark={setCta} />;
    if (b.kind === 'offer') return <OfferCard key={i} ctx={ctx} />;
    if (b.kind === 'proof') return <Proof key={i} block={b} ctx={ctx} />;
    if (b.kind === 'faq') return <Questions key={i} block={b} ctx={ctx} />;
    if (b.kind === 'closing') return <Closing key={i} block={b} ctx={ctx} mark={setEnd} />;
    const custom = props.blocks?.[b.kind];
    return custom === undefined ? null : <div key={i}>{custom(b)}</div>;
  };
  return (
    <div className="lw-landing" data-template={page.template} lang={page.locale}>
      {page.blocks.map(draw)}
      {ctaPlace === 'above' && endPlace !== 'on' ? <StickyBar ctx={ctx} /> : null}
      {s.sheet ? <OfferSheet ctx={ctx} onClose={s.closeSheet} /> : null}
    </div>
  );
}
