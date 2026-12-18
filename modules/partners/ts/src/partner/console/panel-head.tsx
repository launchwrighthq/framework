/** @jsxImportSource react */
// The head of a partner panel and the text downloads of the pages. In the partner console the shell
// draws the page title, so the status, the buttons and the primary action go to its title row. In
// an operator tab the panel draws its own head under the tab bar.
import { PageHeader, PrimaryAction, type PrimaryActionProps } from '@launchwrighthq/console/react';
import { SectionHead } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

export interface PanelHeadProps {
  level: 1 | 2;
  title: string;
  /** True on a detail page: `title` names the record and replaces the page title in the shell. */
  record?: boolean;
  /** The muted line under the title. */
  description?: string;
  status?: ReactNode;
  actions?: ReactNode;
  /** The main action of the panel, with the plus icon by default. */
  primary?: PrimaryActionProps;
}

export function PanelHead({ level, title, record, description, status, actions, primary }: PanelHeadProps): ReactNode {
  const main = primary === undefined ? null : <PrimaryAction {...primary} />;
  if (level === 2) {
    const buttons = (actions ?? null) === null && main === null ? null : (
      <>
        {actions}
        {main}
      </>
    );
    return <SectionHead level={2} title={title} description={description} status={status ?? null} actions={buttons} />;
  }
  const extra = (status ?? null) === null && (actions ?? null) === null ? undefined : (
    <span className="lw-partners-head-actions">
      {status}
      {actions}
    </span>
  );
  return (
    <PageHeader
      {...(record === true ? { title } : {})}
      {...(description === undefined ? {} : { description })}
      {...(extra === undefined ? {} : { actions: extra })}
      {...(primary === undefined ? {} : { primary })}
    />
  );
}

/** Saves a text that the page made as a file of the browser. */
export function saveText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
