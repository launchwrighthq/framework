import { Tabs } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { useLab } from '../context.mts';
import { ExtensionSlot } from '../extend/ExtensionSlot.tsx';
import type { LabExtensionApi } from '../extend/types.mts';
import type { ExtensionState } from '../extend/use-extension.mts';
import type { ExperimentDetail } from '../types.mts';

export interface ViewRegionProps {
  detail: ExperimentDetail;
  extension: ExtensionState;
  lab: LabExtensionApi;
  /** The type view, with the toolbar slot inside it. */
  view: ReactNode;
}

/** The type view, the tab of an extension next to it, and the below slot under it. */
export function ViewRegion({ detail, extension, lab, view }: ViewRegionProps): ReactNode {
  const { location } = useLab();
  const tabName = detail.meta.extend?.tab;
  const hasTab = Boolean(extension.module?.tab) || Boolean(extension.error && tabName);
  return (
    <div className="lab-region">
      {hasTab ? (
        <Tabs
          label="View"
          value={location.query.get('tab') === 'extend' ? 'extend' : 'view'}
          onChange={(id) => location.setQuery({ tab: id === 'extend' ? 'extend' : null })}
          items={[
            { id: 'view', label: detail.experiment.type, content: () => view },
            { id: 'extend', label: tabName ?? 'Extension', content: () => <ExtensionSlot slot="tab" extension={extension} lab={lab} /> },
          ]}
        />
      ) : (
        view
      )}
      <ExtensionSlot slot="below" extension={extension} lab={lab} />
    </div>
  );
}
