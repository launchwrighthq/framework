// The Realtime users card of the online users page: a full-width world map with a bubble per
// country of the users online now, and a card over its bottom left corner with the users of the last
// 30 and 5 minutes and the users of each minute. Under 640 px the card sits under the map.
import { BlockSkeleton, Card } from '@launchwrighthq/ui/react';
import { lazy, type ReactNode, Suspense } from 'react';
import { useT } from '../../react/services/chart-frame.tsx';
import type { Poll } from '../../react/services/data.mts';
import { LoadFailure } from '../../react/services/load-failure.tsx';
import { OnlineMinutes } from './online-minutes.tsx';
import { countBy, loadWorldMap, MAP_PLACEHOLDER, type PresenceView } from './realtime.tsx';
import '../../react/services/css/chart.css';
import '../../react/services/css/realtime.css';

const WorldMap = lazy(loadWorldMap);
const count = (n: number): string => new Intl.NumberFormat('en-US').format(n);

/** The green dot and "Live" after the title while the reads answer. */
function LiveMark(): ReactNode {
  return (
    <span className="lw-console-live">
      <span className="lw-console-live-dot" aria-hidden="true" />
      Live
    </span>
  );
}

function Figure({ label, value }: { label: string; value: number | undefined }): ReactNode {
  return (
    <div className="lw-console-realtime-figure">
      <span className="lw-console-realtime-figure-label">{label}</span>
      {value === undefined ? <BlockSkeleton height={40} /> : <strong className="lw-console-realtime-figure-value">{count(value)}</strong>}
    </div>
  );
}

/** The users online now on the map, and the figures of the last 30 minutes over it. */
export function RealtimeOverview({ online }: { online: Poll<PresenceView> }): ReactNode {
  const t = useT();
  const data = online.data;
  const loading = data === undefined && online.error === null;
  const values = new Map(countBy(data?.rows ?? [], 'country').map((c) => [c.key, c.value]));
  return (
    <Card title="Realtime users" status={data === undefined ? undefined : <LiveMark />} className="lw-console-realtime">
      {data === undefined && online.error !== null ? (
        <LoadFailure error={online.error} onRetry={online.refresh} t={t} />
      ) : (
        <div className="lw-console-realtime-stage">
          <Suspense fallback={MAP_PLACEHOLDER}>
            <WorldMap mode="bubbles" zoom values={values} label="Users online now by country" metric="Online now" formatValue={count} loading={loading} />
          </Suspense>
          <div className="lw-console-realtime-card" role="group" aria-label="Users online in the last 30 minutes">
            <div className="lw-console-realtime-figures">
              <Figure label="Online in the last 30 minutes" value={data?.last30} />
              <Figure label="Online in the last 5 minutes" value={data?.last5} />
            </div>
            <OnlineMinutes minutes={data?.minutes ?? []} loading={loading} formatValue={count} />
          </div>
        </div>
      )}
    </Card>
  );
}
