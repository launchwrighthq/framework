import { Badge, RelativeTime } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { formatUsd } from '../format.mts';
import type { RoundRow } from '../order.mts';
import { statusTone, TYPE_TONE } from '../shell/tones.mts';
import { NameCell } from './NameCell.tsx';
import { pickText } from './pick-text.mts';

/** One experiment in the home list. A broken one names its fault in place of the other cells. */
export function HomeRow({ row }: { row: RoundRow }): ReactNode {
  const e = row.experiment;
  if (e.fault) {
    return (
      <tr className="lab-row-fault">
        <NameCell e={e} depth={row.depth} />
        <td />
        <td colSpan={6}>
          <Badge tone="error">{e.fault}</Badge>
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <NameCell e={e} depth={row.depth} />
      <td>
        <Badge tone={TYPE_TONE}>{e.type}</Badge>
      </td>
      <td>
        <Badge tone={statusTone(e.status)}>{e.status}</Badge>
      </td>
      <td className="lab-num">{e.variants.length}</td>
      <td>{pickText(e)}</td>
      <td className="lab-num">{e.answers > 0 ? e.answers : ''}</td>
      <td className="lab-num">{e.spentUsd === null ? '' : formatUsd(e.spentUsd)}</td>
      <td>{e.lastChange ? <RelativeTime at={e.lastChange} /> : 'not committed'}</td>
    </tr>
  );
}
