/** @jsxImportSource react */
// The review of a `partners.landing` request in the operator queue: what the partner asks, the
// item and the template, and a preview of each variant of the generation that an approval
// publishes, read through the twin route of the landing.
import { useConsole, usePoll } from '@launchwrighthq/console/react';
import { Alert } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { LandingCard, LandingPreview } from '../../partner/console/landing-data.tsx';

/** The detail that the landing kind loads for its review. */
export interface LandingReviewDetail {
  landingId: string;
  ask: 'public' | 'generation';
  generation: number;
  template: string;
  subject: { kind: string; key: string };
  liveGeneration: number | null;
  public: boolean;
}

export const isLanding = (detail: unknown): boolean => typeof detail === 'object' && detail !== null && 'landingId' in detail && 'ask' in detail;

function Fact({ label, value }: { label: string; value: ReactNode }): ReactNode {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function LandingReview({ detail, slug }: { detail: LandingReviewDetail; slug: string }): ReactNode {
  const { client } = useConsole();
  const read = usePoll((signal) => client.get<LandingCard & { previews: LandingPreview[] }>(`/partners/${encodeURIComponent(slug)}/landings/${detail.landingId}`, undefined, signal), null, { key: detail.landingId });
  const previews = (read.data?.previews ?? []).filter((p) => p.generation === detail.generation);
  const first = previews[0];
  return (
    <>
      <dl className="lw-partners-facts" aria-label="Landing request">
        <Fact label="Asks" value={detail.ask === 'public' ? 'Make the landing public' : `Publish generation ${detail.generation}`} />
        <Fact label="Item" value={read.data?.subject.title ?? `${detail.subject.kind} ${detail.subject.key}`} />
        <Fact label="Template" value={detail.template} />
        <Fact label="Generation" value={String(detail.generation)} />
        <Fact label="Live now" value={detail.liveGeneration === null ? 'Nothing yet' : `Generation ${detail.liveGeneration}, ${detail.public ? 'public' : 'private'}`} />
      </dl>
      {read.error !== null ? <Alert tone="error">The preview did not load.</Alert> : null}
      {first?.url != null ? <iframe className="lw-partners-phone" title={`Preview of variant ${first.variant.toUpperCase()}`} src={first.url} /> : null}
      {previews.length > 0 ? (
        <ul className="lw-partners-drawer-list" aria-label="Previews">
          {previews.map((p) =>
            p.url === null ? null : (
              <li key={p.variant}>
                <a href={p.url} target="_blank" rel="noreferrer">{`Variant ${p.variant.toUpperCase()}`}</a>
              </li>
            ),
          )}
        </ul>
      ) : null}
    </>
  );
}
