/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { boolean, defineStory, json, type Story, text } from '../../../stories/index.mts';
import { PageHeader } from '../page-header.tsx';
import { StatusBadge } from '../status-badge.tsx';
import { Breadcrumb, type Crumb } from '../wayfinding.tsx';
import { actionButton } from './action-button.tsx';

const CRUMBS: Crumb[] = [
  { label: 'Billing', href: '#billing' },
  { label: 'Invoices', href: '#invoices' },
  { label: 'INV-2026-0042' },
];

function PageHeaderStory(props: { title: string; description: string; breadcrumb: Crumb[]; actions: string; titleAdornment: string; loading: boolean }): JSX.Element {
  return (
    <PageHeader
      title={props.title}
      titleAdornment={
        props.titleAdornment ? (
          <StatusBadge tone="success" variant="soft">
            {props.titleAdornment}
          </StatusBadge>
        ) : undefined
      }
      description={props.description}
      breadcrumb={props.breadcrumb.length > 0 ? <Breadcrumb items={props.breadcrumb} /> : undefined}
      actions={actionButton(props.actions)}
      loading={props.loading}
    />
  );
}

export const pageHeaderStories: Story[] = [
  defineStory<unknown>({
    id: 'page-header',
    layout: 'fill',
    group: 'Content',
    component: PageHeader,
    render: PageHeaderStory,
    about: 'The top of a page: the h1, a line under it, a breadcrumb above it and the actions of the page.',
    controls: {
      title: text('Invoices', { about: 'The h1 of the page.' }),
      description: text('Every invoice of the workspace, newest first.', { about: 'A line under the title.' }),
      breadcrumb: json(CRUMBS, { type: 'JSX.Element', about: 'A breadcrumb above the title. This story draws the crumbs with Breadcrumb.' }),
      titleAdornment: text('', { type: 'JSX.Element', about: 'A badge after the title, outside the heading.' }),
      loading: boolean(false, { about: 'A thin bar over the header while the page reads its data again.' }),
      actions: text('New invoice', { type: 'JSX.Element', about: 'Controls on the right. This story shows the text in a button.' }),
    },
    presets: { loading: { loading: true }, 'with badge': { title: 'Northwind Studio', titleAdornment: 'Active' }, plain: { breadcrumb: [], actions: '' }, 'long text': { title: 'Invoices of the website redesign project for the spring campaign' } },
  }),
];
