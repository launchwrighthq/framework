import { Alert, BlockSkeleton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { useLab } from '../context.mts';
import { isReady } from '../types.mts';
import { useLoad } from '../use-load.mts';
import { ExperimentBody } from './ExperimentBody.tsx';

/** The placeholder height of an experiment that reads: the header and the top of the view region. */
const SCREEN_HEIGHT = 480;

/** Reads one experiment and shows it, or names why it did not load or why its `meta.json` is broken. */
export function ExperimentScreen({ slug }: { slug: string }): ReactNode {
  const { api } = useLab();
  const loaded = useLoad(() => api.experiment(slug), [api, slug]);
  const data = loaded.data;
  if (loaded.error && !data) {
    return (
      <div className="lab-page">
        <Alert tone="error" title={`${slug} did not load`}>
          {loaded.error.message}
        </Alert>
      </div>
    );
  }
  if (!data) {
    return (
      <section className="lab-page" aria-label={`Reading ${slug}`}>
        <BlockSkeleton height={SCREEN_HEIGHT} />
      </section>
    );
  }
  if (!isReady(data)) {
    return (
      <div className="lab-page">
        <h1 className="lab-fault">{slug}</h1>
        <Alert tone="error" title="meta.json is broken">
          {`${data.experiment.fault ?? 'meta.json does not parse'}. Run lw lab check for the fix.`}
        </Alert>
      </div>
    );
  }
  return <ExperimentBody key={slug} detail={data} reload={loaded.reload} />;
}
