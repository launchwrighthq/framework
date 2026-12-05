import type { ReactNode } from 'react';
import type { ExperimentDetail } from '../types.mts';

/** The custom page of a data, model or review experiment, in the view region. A ui experiment shows it in the device frames. */
export function CustomView({ detail, toolbar }: { detail: ExperimentDetail; toolbar?: ReactNode }): ReactNode {
  const e = detail.experiment;
  return (
    <div className="lab-view">
      {toolbar}
      {detail.customUrl ? (
        <iframe className="lab-custom-page" src={detail.customUrl} title={`Custom page of ${e.slug}`} />
      ) : (
        <p className="lab-error">{`meta.json names the custom page ${e.custom?.page ?? ''}, but the server gives no URL for it.`}</p>
      )}
    </div>
  );
}
