import type { ReactNode } from 'react';
import { useLab } from '../context.mts';
import type { ExperimentDetail } from '../types.mts';
import { deviceLabel } from './fit.mts';
import { useFocusKeys } from './focus-keys.mts';
import { shotName, shotUrl } from './frame-url.mts';
import { LabCell } from './LabCell.tsx';
import { type FoundStates, shownStates, type UiSwitches, variantStates } from './switches.mts';
import { VariantCards } from './VariantCards.tsx';

const FOCUS_BOX = { width: 900, height: 680 };

export interface FocusViewProps {
  detail: ExperimentDetail;
  switches: UiSwitches;
  found: FoundStates;
  onFocus(id: string): void;
  onStates?(variant: string, states: string[]): void;
}

/** One variant on one device at full size, in the first state on that it has, the variant cards, and the facts of the frame. */
export function FocusView({ detail, switches, found, onFocus, onStates }: FocusViewProps): ReactNode {
  const { win } = useLab();
  const variants = detail.experiment.variants.filter((v) => switches.variants.includes(v.id));
  const ids = variants.map((v) => v.id);
  const current = ids.includes(switches.focus) ? switches.focus : (ids[0] ?? '');
  useFocusKeys(win, ids, current, onFocus);
  const device = detail.devices.find((d) => d.name === switches.devices[0]);
  if (!device || current === '') return <p className="lab-muted">Turn on a variant and a device.</p>;
  const own = variantStates(detail, found, current);
  const state = shownStates(switches, own)[0] ?? own?.[0] ?? '';
  const choice = { device: device.name, platform: switches.platform, theme: switches.theme, locale: switches.locale, state };
  const shot = shotName(current, choice);
  return (
    <div className="lab-focus">
      <VariantCards variants={variants} current={current} onChoose={onFocus} />
      <div className="lab-focus-frame">
        <LabCell detail={detail} variant={current} device={device} switches={switches} state={state} box={FOCUS_BOX} onStates={onStates} />
        <p className="lab-focus-count">{`${current}, ${ids.indexOf(current) + 1} of ${ids.length}`}</p>
      </div>
      <aside className="lab-focus-facts">
        <h3>{`${deviceLabel(device.name)}, ${switches.platform}`}</h3>
        <p className="lab-muted">{`${device.width} x ${device.height} at scale ${device.scale}.`}</p>
        <h3>Shot</h3>
        <p className="lab-muted lab-path">{shotUrl(detail.shots, shot) ? `shots/${shot}` : `shots/${shot}, not taken yet`}</p>
      </aside>
    </div>
  );
}
