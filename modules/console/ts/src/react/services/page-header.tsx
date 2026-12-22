// The page header of a console page. In the shell it draws its buttons in the title row and can
// set the title, so a page never draws its title a second time. Outside the shell it draws the
// whole header. The primary action carries a leading icon, the plus by default.
import { Button, type ButtonProps, Count, SectionHead } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext, useEffect } from 'react';
import { type ConsoleIconName, Icon } from './icons.tsx';
import { PageActions, PageActionsContext, type PageCrumb, PageHeadContext } from './page-actions.tsx';
import { useNavigate } from './router.tsx';

export interface ActionButtonProps extends ButtonProps {
  /** The icon before the label. */
  icon: ConsoleIconName;
}

/** A kit button with a leading icon. */
export function ActionButton({ icon, children, ...rest }: ActionButtonProps): ReactNode {
  return (
    <Button {...rest}>
      <Icon name={icon} size={16} />
      {children}
    </Button>
  );
}

export interface PrimaryActionProps {
  label: string;
  /** Default `plus`. */
  icon?: ConsoleIconName;
  /** Runs on a click. */
  onClick?: () => void;
  /** A console path that a click opens, when there is no `onClick`. */
  to?: string;
  disabled?: boolean;
}

/** The primary action that opens a console path. It needs the console router. */
function PrimaryLink({ label, icon, to, disabled }: { label: string; icon: ConsoleIconName; to: string; disabled: boolean | undefined }): ReactNode {
  const navigate = useNavigate();
  return (
    <ActionButton icon={icon} variant="primary" onClick={() => void navigate(to)} disabled={disabled}>
      {label}
    </ActionButton>
  );
}

/** The main action of a page, for example "Add operator": a primary button with a leading icon. */
export function PrimaryAction({ label, icon = 'plus', onClick, to, disabled }: PrimaryActionProps): ReactNode {
  if (onClick === undefined && to !== undefined) return <PrimaryLink label={label} icon={icon} to={to} disabled={disabled} />;
  return (
    <ActionButton icon={icon} variant="primary" onClick={onClick} disabled={disabled}>
      {label}
    </ActionButton>
  );
}

export interface PageHeaderProps {
  /** The title in place of the title of the meta, for example the name of a record. */
  title?: string;
  /** The muted line under the title. */
  description?: string;
  /** The breadcrumb steps between the sidebar entry and the title. A step with `to` is a link that the leave guard holds. */
  crumbs?: readonly PageCrumb[];
  /** The number after the title, for example the total of a list. Null draws a placeholder until the first answer. */
  count?: number | null | undefined;
  /** The unit of the count for assistive technology: "projects" reads "1,284 projects". Default: the title in lower case. */
  countLabel?: string;
  /** The other buttons, before the primary action. */
  actions?: ReactNode;
  primary?: PrimaryActionProps;
}

/** The count of a title row, or undefined for a page with none. */
export function titleCount(title: string, count: number | null | undefined, label: string | undefined): ReactNode {
  return count === undefined ? undefined : <Count value={count} label={label ?? title.toLowerCase()} />;
}

/** The title, the breadcrumb steps, the count, the actions and the primary action of a page. */
export function PageHeader({ title, description, crumbs, count, countLabel, actions, primary }: PageHeaderProps): ReactNode {
  const inShell = useContext(PageActionsContext) !== null;
  const setHead = useContext(PageHeadContext);
  // A text, so a page that writes its crumbs inline sets the head once and not on each render.
  const trail = JSON.stringify(crumbs ?? []);
  useEffect(() => {
    const steps = JSON.parse(trail) as PageCrumb[];
    if (setHead === null || (title === undefined && description === undefined && count === undefined && steps.length === 0)) return undefined;
    setHead({ title, description, count, countLabel, crumbs: steps });
    return () => setHead(null);
  }, [setHead, title, description, count, countLabel, trail]);
  const buttons =
    actions === undefined && primary === undefined ? null : (
      <>
        {actions}
        {primary === undefined ? null : <PrimaryAction {...primary} />}
      </>
    );
  if (inShell) return buttons === null ? null : <PageActions>{buttons}</PageActions>;
  return (
    <SectionHead
      level={1}
      title={title ?? ''}
      description={description}
      status={titleCount(title ?? '', count, countLabel)}
      actions={buttons ?? undefined}
      classes={{ title: 'lw-console-title' }}
      className="lw-console-title-row"
    />
  );
}
