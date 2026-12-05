import type { ReactNode } from 'react';
import type { CaseOutput } from '../types.mts';
import { MediaBody } from './MediaBody.tsx';
import { mediaOf } from './media.mts';

export interface OutputBodyProps {
  variant: string;
  out: CaseOutput | undefined;
  /** The URL of an output file named by a relative path. */
  fileUrl(path: string): string;
}

/** The output of one variant for one case: its error, a media file, or text. */
export function OutputBody({ variant, out, fileUrl }: OutputBodyProps): ReactNode {
  if (!out) return <p className="lab-muted">No output in this run.</p>;
  if (out.error) return <p className="lab-error">{out.error}</p>;
  const media = mediaOf(out.output);
  const raw = String(out.output);
  const value = media === 'text' || /^(\/|https?:)/.test(raw) ? out.output : fileUrl(raw);
  return <MediaBody media={media} value={value} label={`Output of ${variant}`} />;
}
