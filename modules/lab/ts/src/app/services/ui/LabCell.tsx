import type { ReactNode } from 'react';
import type { ExperimentDetail, LabDeviceInfo } from '../types.mts';
import { cellSource } from './cell-source.mts';
import { deviceLabel } from './fit.mts';
import { LabFrame } from './LabFrame.tsx';
import type { UiSwitches } from './switches.mts';

export interface LabCellProps {
  detail: ExperimentDetail;
  variant: string;
  device: LabDeviceInfo;
  switches: UiSwitches;
  /** The state of the frame. An empty state lets the frame take its first state. */
  state: string;
  box: { width: number; height: number };
  /** Gets the states that the live frame of the variant names. */
  onStates?: ((variant: string, states: string[]) => void) | undefined;
}

/** One variant on one device: the live frame, the shot, or a note that names the missing shot. */
export function LabCell({ detail, variant, device, switches, state, box, onStates }: LabCellProps): ReactNode {
  const choice = { device: device.name, platform: switches.platform, theme: switches.theme, locale: switches.locale, state };
  const source = cellSource(detail, variant, choice);
  const title = `${variant} on ${deviceLabel(device.name)}, ${switches.platform}${state ? `, ${state}` : ''}`;
  if (source.kind === 'missing') {
    return (
      <div className="lab-frame-missing" style={{ width: box.width }}>
        <p>{`No shot shots/${source.shot}.`}</p>
        <p className="lab-muted">Run lw lab shot to take it.</p>
      </div>
    );
  }
  return <LabFrame src={source.src} device={device} platform={switches.platform} theme={switches.theme} title={title} box={box} shot={source.kind === 'shot'} onStates={onStates && ((states) => onStates(variant, states))} />;
}
