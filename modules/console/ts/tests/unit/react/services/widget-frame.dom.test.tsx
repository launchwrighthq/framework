// The widget frame in jsdom: its head, a Card in its body, its controls and its failure line.
import { BlockSkeleton, Button, Card, ListSkeleton } from '@launchwrighthq/ui/react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, defineWidget, usePoll, useWidgetData, type WidgetDef, WidgetFrame, type WidgetFrameEdit, type WidgetProps } from '../../../../src/react/index.mts';
import { fakeApi, meOf, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

interface Spy {
  choices: WidgetProps[];
  hidden: number;
}

function mount(widget: WidgetDef, choice: WidgetProps, opts: { editing?: boolean } = {}): Spy {
  const spy: Spy = { choices: [], hidden: 0 };
  render(
    <WithConsole me={meOf(['console.enter'])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
      <WidgetFrame
        widget={widget}
        choice={choice}
        editing={opts.editing ?? false}
        onChange={(c) => spy.choices.push(c)}
        onHide={() => {
          spy.hidden += 1;
        }}
      />
    </WithConsole>,
  );
  return spy;
}

function CardBody(): ReactNode {
  return (
    <Card title="Failures by action" actions={<Button size="sm">Open</Button>}>
      <p>14 failures</p>
    </Card>
  );
}

let failing = true;
function Flaky(): ReactNode {
  if (failing) throw new Error('queue.read failed');
  return <p>5 workers</p>;
}

describe('WidgetFrame', () => {
  it('draws one level 3 head that carries the title and actions of a Card in the body', () => {
    mount(defineWidget({ id: 'queue.failures', title: 'Failures', component: CardBody }), { range: null, filters: {} });
    const headings = screen.getAllByRole('heading');
    expect(headings.map((h) => `${h.tagName} ${h.textContent}`)).toEqual(['H3 Failures by action']);
    expect(screen.getByRole('region', { name: 'Failures by action' }).querySelector('.lw-section-head__actions')?.textContent).toContain('Open');
    expect(screen.getByText('14 failures')).toBeTruthy();
  });

  it('reports a new range and a new filter value with the rest of the choice', () => {
    const widget = defineWidget({
      id: 'queue.depth',
      title: 'Queue depth',
      ranges: ['today', '7d'],
      filters: [
        {
          key: 'worker',
          label: 'Worker',
          options: [
            { value: '', label: 'Any worker' },
            { value: 'w1', label: 'Worker 1' },
          ],
        },
      ],
      component: () => <p>42</p>,
    });
    const spy = mount(widget, { range: '7d', filters: { worker: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Queue depth: Range' }), { target: { value: 'today' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Queue depth: Worker' }), { target: { value: 'w1' } });
    expect(spy.choices).toEqual([
      { range: 'today', filters: { worker: '' } },
      { range: '7d', filters: { worker: 'w1' } },
    ]);
  });

  it('shows no range picker for a widget without ranges', () => {
    mount(defineWidget({ id: 'online', title: 'Online now', component: () => <p>3</p> }), { range: null, filters: {} });
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('calls onHide from the Hide item of its menu', () => {
    const spy = mount(defineWidget({ id: 'online', title: 'Online now', component: () => <p>3</p> }), { range: null, filters: {} });
    fireEvent.click(screen.getByRole('button', { name: 'Online now: menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide' }));
    expect(spy.hidden).toBe(1);
  });

  it('shows a failed widget as one line with Retry, and Retry mounts the widget again', () => {
    failing = true;
    mount(defineWidget({ id: 'workers', title: 'Active workers', component: Flaky }), { range: null, filters: {} });
    expect(screen.getByRole('alert').textContent).toBe('Could not load: queue.read failedRetry');
    expect(screen.getByRole('heading', { name: 'Active workers' })).toBeTruthy();
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('5 workers')).toBeTruthy();
  });

  it('draws the grip only in edit mode', () => {
    const widget = defineWidget({ id: 'online', title: 'Online now', component: () => <p>3</p> });
    mount(widget, { range: null, filters: {} });
    expect(document.querySelector('.lw-console-widget-grip')).toBeNull();
    cleanup();
    mount(widget, { range: null, filters: {} }, { editing: true });
    expect(document.querySelector('.lw-console-widget-grip')?.getAttribute('draggable')).toBe('true');
  });

  it('marks a bleed frame and a fit frame for the CSS', () => {
    const body = { component: () => <p>3</p> };
    mount(defineWidget({ id: 'map', title: 'Map', bleed: true, ...body }), { range: null, filters: {} });
    mount(defineWidget({ id: 'list', title: 'List', fit: true, ...body }), { range: null, filters: {} });
    const marks = ['Map', 'List'].map((name) => ({ ...screen.getByRole('region', { name }).dataset }));
    expect(marks).toEqual([{ bleed: 'true' }, { fit: 'true' }]);
  });

  it('marks the frame as the size container of the narrow layout', () => {
    mount(defineWidget({ id: 'online', title: 'Online now', component: () => <p>3</p> }), { range: null, filters: {} });
    const frame = screen.getByRole('region', { name: 'Online now' });
    expect(frame.className.split(' ')).toContain('lw-console-widget-frame');
    expect(frame.querySelector(':scope > .lw-console-widget-top > .lw-section-head')?.className).toContain('lw-console-widget-head');
  });
});

/** The reads of the Reader body, in order: settle one with its resolve or reject. */
let reads: Array<{ resolve: (v: string) => void; reject: (e: Error) => void }> = [];

function Reader({ range }: WidgetProps): ReactNode {
  const poll = usePoll(() => new Promise<string>((resolve, reject) => reads.push({ resolve, reject })), null, { key: range });
  const data = useWidgetData(poll);
  return data === undefined ? <BlockSkeleton height={38} /> : <p>{data}</p>;
}

const READER = defineWidget({ id: 'queue.workers', title: 'Workers', ranges: ['today', '7d'], component: Reader });

function frameOf(choice: WidgetProps, ready = true): ReactNode {
  return (
    <WithConsole me={meOf(['console.enter'])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
      <WidgetFrame widget={READER} choice={choice} ready={ready} onChange={() => undefined} onHide={() => undefined} />
    </WithConsole>
  );
}

describe('WidgetFrame loading', () => {
  afterEach(() => {
    reads = [];
  });

  it('draws the body placeholder on the first load and no progress bar', () => {
    render(frameOf({ range: 'today', filters: {} }));
    const frame = screen.getByRole('region', { name: 'Workers' });
    expect(frame.querySelector('.lw-console-widget-body > .lw-block-skeleton')).not.toBeNull();
    expect(frame.querySelector('.lw-card__progress')).toBeNull();
    expect(frame.getAttribute('aria-busy')).toBeNull();
    expect(frame.textContent).not.toContain('Loading');
  });

  it('keeps the old body dimmed under the progress bar after a range change', async () => {
    const view = render(frameOf({ range: 'today', filters: {} }));
    await act(async () => reads[0]?.resolve('3 workers'));
    const frame = screen.getByRole('region', { name: 'Workers' });
    view.rerender(frameOf({ range: '7d', filters: {} }));
    expect(frame.className.split(' ')).toContain('lw-card--refreshing');
    expect(frame.getAttribute('aria-busy')).toBe('true');
    expect(frame.querySelector(':scope > .lw-card__progress')).not.toBeNull();
    expect(screen.getByText('3 workers')).toBeTruthy();
    expect(frame.querySelector('.lw-block-skeleton')).toBeNull();
    await act(async () => reads[1]?.resolve('5 workers'));
    expect(screen.getByText('5 workers')).toBeTruthy();
    expect(frame.querySelector('.lw-card__progress')).toBeNull();
    expect(frame.getAttribute('aria-busy')).toBeNull();
  });

  it('replaces the body with the error and Retry when a refetch fails', async () => {
    const view = render(frameOf({ range: 'today', filters: {} }));
    await act(async () => reads[0]?.resolve('3 workers'));
    view.rerender(frameOf({ range: '7d', filters: {} }));
    await act(async () => reads[1]?.reject(new Error('queue.read failed')));
    expect(screen.getByRole('alert').textContent).toBe('Could not load: queue.read failedRetry');
    expect(screen.queryByText('3 workers')).toBeNull();
  });

  it('draws the placeholder of the widget while the saved choice loads, else a block', () => {
    render(frameOf({ range: 'today', filters: {} }, false));
    expect(document.querySelector('.lw-console-widget-body > .lw-block-skeleton')).not.toBeNull();
    expect(reads).toHaveLength(0);
    cleanup();
    const listed = defineWidget({ id: 'queue.top', title: 'Top queues', placeholder: <ListSkeleton rows={4} />, component: () => <p>4 queues</p> });
    render(
      <WithConsole me={meOf(['console.enter'])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
        <WidgetFrame widget={listed} choice={{ range: null, filters: {} }} ready={false} onChange={() => undefined} onHide={() => undefined} />
      </WithConsole>,
    );
    expect(document.querySelectorAll('.lw-console-widget-body > .lw-list-skeleton > .lw-list-skeleton__row')).toHaveLength(4);
  });

  it('draws the range picker in the ghost style with a calendar icon', () => {
    render(frameOf({ range: 'today', filters: {} }));
    const range = screen.getByRole('combobox', { name: 'Workers: Range' }).closest('.lw-console-range');
    expect(range?.getAttribute('data-variant')).toBe('ghost');
    expect(range?.querySelector('.lw-console-range-field > svg')).not.toBeNull();
  });
});

describe('WidgetFrame of a board in edit mode', () => {
  const online = defineWidget({ id: 'online', title: 'Online now', entity: { Picker: () => null, Label: ({ entity }) => <em>{entity}</em> }, component: () => <p>3</p> });
  const draw = (edit?: WidgetFrameEdit): void => {
    render(
      <WithConsole me={meOf(['console.enter'])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
        <WidgetFrame widget={online} choice={{ range: null, filters: {}, entity: 'site-1' }} onChange={() => undefined} edit={edit} />
      </WithConsole>,
    );
  };

  it('draws a grip button and Remove as the one entry of its menu', () => {
    const removed: string[] = [];
    draw({ lifted: true, onGripKeyDown: () => undefined, onRemove: () => removed.push('online') });
    expect(screen.getByRole('button', { name: 'Move Online now' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Online now: menu' }));
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['Remove']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(removed).toEqual(['online']);
  });

  it('draws no menu without edit mode and Hide, and names the entity beside the title', () => {
    draw();
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(document.querySelector('.lw-console-widget-head .lw-console-widget-entity')?.textContent).toBe('site-1');
  });
});

describe('WidgetFrame with a refreshing Card', () => {
  it('draws the progress bar of a framed Card that reads again', () => {
    const body = (): ReactNode => (
      <Card title="Failures" refreshing>
        <p>14 failures</p>
      </Card>
    );
    mount(defineWidget({ id: 'queue.failures', title: 'Failures', component: body }), { range: null, filters: {} });
    const frame = screen.getByRole('region', { name: 'Failures' });
    expect(frame.querySelector(':scope > .lw-card__progress')).not.toBeNull();
    expect(frame.className.split(' ')).toContain('lw-card--refreshing');
  });
});
