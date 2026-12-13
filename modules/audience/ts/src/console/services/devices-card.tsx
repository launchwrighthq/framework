/** @jsxImportSource react */
// The Devices card: distinct users seen in the range per surface group (Telegram, Installed PWA,
// Web) and OS. Each share is of the sum of every row, so a person on two surfaces counts twice.
import { BarList } from '@launchwrighthq/console/react';
import { Card } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { countText, keyLabel } from './labels.mts';
import { CardRangeSelect, ReadState } from './parts.tsx';
import { type CardRange, DEFAULT_RANGE, useAudienceRead } from './scope.mts';
import type { DevicesView } from './wire.mts';

const GROUPS: Readonly<Record<DevicesView['groups'][number]['group'], string>> = { telegram: 'Telegram', pwa: 'Installed PWA', web: 'Web' };

function DeviceGroups({ data }: { data: DevicesView }): ReactNode {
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
  const [range, setRange] = useState<CardRange>(DEFAULT_RANGE);
  const read = useAudienceRead<DevicesView>('/audience/devices', { range });
  return (
    <Card title="Devices" description="Two surfaces count a person twice." actions={<CardRangeSelect card="Devices" value={range} onChange={setRange} />}>
      <ReadState read={read} rows={6}>
        {(data) => <DeviceGroups data={data} />}
      </ReadState>
    </Card>
  );
}
