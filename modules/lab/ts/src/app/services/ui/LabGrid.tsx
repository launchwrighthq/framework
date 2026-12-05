import type { ReactNode } from 'react';
import type { ExperimentDetail } from '../types.mts';
import { LabCell } from './LabCell.tsx';
import { type FoundStates, shownStates, type UiSwitches, variantStates } from './switches.mts';

/** The height of one grid row of frames, in CSS pixels. */
const ROW_PX = 420;
const MAX_FRAME_PX = 720;

export interface LabGridProps {
  detail: ExperimentDetail;
  switches: UiSwitches;
  found: FoundStates;
  onStates?(variant: string, states: string[]): void;
}

/** Each variant in a row, each state on of the variant in a line, and each device in a column. */
export function LabGrid({ detail, switches, found, onStates }: LabGridProps): ReactNode {
  const devices = switches.devices.flatMap((name) => detail.devices.filter((d) => d.name === name));
  return (
    <div className="lab-grid">
      {switches.variants.map((id) => {
        const v = detail.experiment.variants.find((x) => x.id === id);
        const states = shownStates(switches, variantStates(detail, found, id));
        return (
          <section key={id} className="lab-grid-row" aria-label={`Variant ${id}`}>
            <h3 className="lab-variant-head">
              <span>{id}</span>
              {v?.caption ? <span className="lab-muted">{v.caption}</span> : v && v.name !== id ? <span className="lab-muted">{v.name}</span> : null}
            </h3>
            {states.length === 0 ? <p className="lab-muted">The variant has none of the states on.</p> : null}
            {states.map((state) => (
              <div key={state} className="lab-grid-state">
                {state ? <p className="lab-grid-state-name lab-muted">{state}</p> : null}
                <div className="lab-grid-frames">
                  {devices.map((d) => (
                    <LabCell key={d.name} detail={detail} variant={id} device={d} switches={switches} state={state} box={{ width: MAX_FRAME_PX, height: ROW_PX }} onStates={onStates} />
                  ))}
                </div>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
