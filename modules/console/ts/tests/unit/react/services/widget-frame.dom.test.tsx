// The widget frame in jsdom: its head, a Card in its body, its controls and its failure line.
import { Button, Card } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, defineWidget, type WidgetDef, WidgetFrame, type WidgetProps } from '../../../../src/react/index.mts';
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

  it('marks the frame as the size container of the narrow layout', () => {
    mount(defineWidget({ id: 'online', title: 'Online now', component: () => <p>3</p> }), { range: null, filters: {} });
    const frame = screen.getByRole('region', { name: 'Online now' });
    expect(frame.className.split(' ')).toContain('lw-console-widget-frame');
    expect(frame.querySelector(':scope > .lw-console-widget-top > .lw-section-head')?.className).toContain('lw-console-widget-head');
  });
});
