/** @jsxImportSource react */
// The Devices card: distinct users seen in the range per surface group (Telegram, Installed PWA,
// Web) and OS. Each share is of the sum of every row, so a person on two surfaces counts twice.
import { BarList } from '@launchwrighthq/console/react';
import { Card } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { countText, keyLabel } from './labels.mts';
import { CardRangeSelect, ReadState } from './parts.tsx';
import { useAudienceRead, useCardRange } from './scope.mts';
import type { DevicesView } from './wire.mts';

const GROUPS: Readonly<Record<DevicesView['groups'][number]['group'], string>> = { telegram: 'Telegram', pwa: 'Installed PWA', web: 'Web' };

/** The rows of the placeholder before the first answer. */
const LOADING_ROWS = 6;

function DeviceGroups({ data }: { data: DevicesView | undefined }): ReactNode {
  if (data === undefined) return <BarList label="Users by device" rows={[]} loading loadingRows={LOADING_ROWS} />;
  const all = data.groups.reduce((n, g) => n + g.total, 0);
  return (
    <div className="lw-audience-groups">
      {data.groups.map((g) => (
        <section key={g.group} aria-label={GROUPS[g.group]}>
          <h3 className="lw-audience-overline">{GROUPS[g.group]}</h3>
          <BarList
            label={`${GROUPS[g.group]} users by OS`}
            rows={g.rows.map((r) => ({ key: r.os, label: keyLabel(r.os), value: r.users, share: all === 0 ? 0 : r.users / all }))}
            expanded
            formatValue={countText}
          />
        </section>
      ))}
    </div>
  );
}

export function DevicesCard(): ReactNode {
  const { range, setRange, ranges } = useCardRange();
  const read = useAudienceRead<DevicesView>('/audience/devices', { range });
  return (
    <Card title="Devices" description="Two surfaces count a person twice." refreshing={read.refreshing} actions={<CardRangeSelect card="Devices" value={range} onChange={setRange} ranges={ranges} />}>
      <ReadState read={read}>
        {(data) => <DeviceGroups data={data} />}
      </ReadState>
    </Card>
  );
}
