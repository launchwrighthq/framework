import type { ReactNode } from 'react';

/** One switcher of the toolbar with its name in front. */
export function Labelled({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <div className="lab-switcher">
      <span className="lab-filter-label">{label}</span>
      {children}
    </div>
  );
}
