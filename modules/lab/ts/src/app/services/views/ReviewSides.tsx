import type { ReactNode } from 'react';
import { MediaBody } from '../compare/MediaBody.tsx';
import type { ReviewItem } from '../types.mts';

/** The sides of one item next to each other: A and B in a blind question, else the variant ids. */
export function ReviewSides({ item }: { item: ReviewItem }): ReactNode {
  return (
    <div className="lab-side-by-side">
      {item.sides.map((s) => (
        <section key={s.side} className="lab-review-side">
          <h3 className="lab-side-name">{s.side}</h3>
          <MediaBody media={s.media} value={s.url} label={`${item.id}, ${s.side}`} textUrl />
        </section>
      ))}
    </div>
  );
}
