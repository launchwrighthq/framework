import type { ExperimentDetail } from '../types.mts';
import { cellUrl, customFrameUrl, type FrameChoice, shotName, shotUrl } from './frame-url.mts';

export type CellSource = { kind: 'live' | 'shot'; src: string } | { kind: 'missing'; shot: string };

/**
 * What one cell shows. A closed experiment shows its shot, because its variants are not built
 * again. A custom page with no shot still shows live. An open experiment shows the live frame, or
 * its custom page in the frame.
 */
export function cellSource(detail: ExperimentDetail, variant: string, choice: FrameChoice): CellSource {
  const e = detail.experiment;
  const live = detail.customUrl ? customFrameUrl(detail.customUrl, variant, choice) : cellUrl(e.slug, variant, choice);
  if (e.status === 'open') return { kind: 'live', src: live };
  const name = shotName(variant, choice);
  const shot = shotUrl(detail.shots, name);
  if (shot) return { kind: 'shot', src: shot };
  return detail.customUrl ? { kind: 'live', src: live } : { kind: 'missing', shot: name };
}
