// The wire form of a modal show record: the body of `POST /v1/modals/events`. The
// client core and the server both read it, so it has no import.

/** How a modal closed. `left`: a route change took its screen away. `replaced`: an instant ask took the slot. */
export const MODAL_OUTCOMES = ['primary', 'secondary', 'close', 'left', 'replaced'] as const;
export type ModalOutcome = (typeof MODAL_OUTCOMES)[number];

/** Where the modal showed: the `PlatformName` of `client`. */
export const MODAL_SURFACES = ['web', 'telegram', 'pwa', 'native'] as const;
export type ModalSurface = (typeof MODAL_SURFACES)[number];

/** A modal id: a letter, then letters, digits, `.`, `_` or `-`, 64 characters at most. */
export const MODAL_ID = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;

/** What a raise showed, read from `track()` of the candidate right after its raise. */
export interface ModalShowFacts {
  /** The A/B test of `abtests` that chose the face of the modal. */
  abtest?: string;
  /** The group of the reader in `abtest`. The server keeps it only when `proof` checks out. */
  variant?: string;
  /** The signed proof of the group, from the launch answer of `abtests`. */
  proof?: string;
  /** A free reference of the product, for example the item that the modal showed. */
  subjectRef?: string;
}

/** The body of `POST /v1/modals/events`. A raise posts `shown`, its close posts `closed`, both with one `showId`. */
export interface ModalEventRequest extends ModalShowFacts {
  event: 'shown' | 'closed';
  /** A UUID that the client makes at the raise. */
  showId: string;
  modal: string;
  surface: ModalSurface;
  /** Only on `closed`. Absent: the modal went with its component. */
  outcome?: ModalOutcome;
  /** Only on `closed`: what a test that can fall back really drew. */
  face?: string;
}
