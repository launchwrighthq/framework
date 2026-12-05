import { type ReactNode, useState } from 'react';
import { useLab } from '../context.mts';
import type { ExperimentDetail } from '../types.mts';
import { FocusView } from '../ui/FocusView.tsx';
import { shotStates } from '../ui/frame-url.mts';
import { LabGrid } from '../ui/LabGrid.tsx';
import { type FoundStates, readSwitches, switchPatch, uiChoices, type UiSwitches } from '../ui/switches.mts';
import { Switchers } from '../ui/Switchers.tsx';

export interface UiViewProps {
  detail: ExperimentDetail;
  toolbar?: ReactNode;
}

const sameList = (a: readonly string[] | undefined, b: readonly string[]): boolean => a !== undefined && a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The Lab UI: the switchers, then each variant on each device in grid mode, or one at full size in
 * focus mode. Without `meta.json` `ui.states`, the states come from the variant files: each live
 * frame names them, and the shot names of a closed experiment name them.
 */
export function UiView({ detail, toolbar }: UiViewProps): ReactNode {
  const { location } = useLab();
  const [framed, setFramed] = useState<FoundStates>({});
  const closed = detail.experiment.status !== 'open';
  const ids = detail.experiment.variants.map((v) => v.id);
  const found = closed ? shotStates(detail.shots, ids, detail.devices.map((d) => d.name), detail.platforms) : framed;
  const switches = readSwitches(location.query, detail, found);
  const change = (next: Partial<UiSwitches>): void => location.setQuery(switchPatch(next));
  const onStates = (variant: string, states: string[]): void => setFramed((prev) => (sameList(prev[variant], states) ? prev : { ...prev, [variant]: states }));
  return (
    <div className="lab-view">
      <Switchers choices={uiChoices(detail, found)} switches={switches} onChange={change} />
      {toolbar}
      {closed ? <p className="lab-muted">The experiment is closed. The frames show its shots.</p> : null}
      {switches.mode === 'focus' ? (
        <FocusView detail={detail} switches={switches} found={found} onFocus={(focus) => change({ focus })} onStates={onStates} />
      ) : (
        <LabGrid detail={detail} switches={switches} found={found} onStates={onStates} />
      )}
    </div>
  );
}
