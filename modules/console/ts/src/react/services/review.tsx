// The review components of the approvals queue: one per request kind. A module that defines an
// approval kind gives the component that shows its payload to the reviewer. A kind with no
// component shows its payload as JSON.
import { type ComponentType, createContext, type ReactNode, useContext } from 'react';

export interface ReviewProps {
  /** The request, as `GET /v1/console/approvals/:id` gives it. */
  request: { id: string; kind: string; payload: unknown; state: string; requestedBy: string; createdAt: string };
}

export interface ReviewComponent {
  readonly kind: string;
  readonly component: ComponentType<ReviewProps>;
}

/** Declares the review component of one approval kind, for example `broadcasts.send`. */
export function defineReview(kind: string, component: ComponentType<ReviewProps>): ReviewComponent {
  return Object.freeze({ kind, component });
}

export const ReviewContext = createContext<readonly ReviewComponent[]>([]);

/** The payload view when no component is registered for the kind. */
export function JsonReview({ request }: ReviewProps): ReactNode {
  return <pre className="lw-console-json">{JSON.stringify(request.payload, null, 2)}</pre>;
}

/** The registered component of the kind, or `JsonReview`. */
export function useReviewComponent(kind: string): ComponentType<ReviewProps> {
  const list = useContext(ReviewContext);
  return list.find((r) => r.kind === kind)?.component ?? JsonReview;
}
