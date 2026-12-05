// The kit: zod forms with the leave guard, the confirm dialog, the data hooks, the widget board
// and the review components of the approvals queue.
import { Input, Toaster } from '@launchwrighthq/ui/react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, useContext } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ConsoleApiError,
  ConsoleContext,
  createMemoryHistory,
  defineReview,
  defineWidget,
  Form,
  refreshAll,
  ReviewContext,
  useReviewComponent,
  usePoll,
  useWrite,
  useZodForm,
  WidgetBoard,
  WidgetContext,
} from '../../../src/react/index.mts';
import { fakeApi, meOf, MODULES, preferenceRoutes, WithConsole } from '../../support/dom.tsx';

afterEach(() => cleanup());

function Toasts(): ReactNode {
  const ctx = useContext(ConsoleContext);
  return ctx ? <Toaster store={ctx.toasts} /> : null;
}

function wrap(children: ReactNode, path = '/form', permissions = ['console.enter']) {
  const history = createMemoryHistory(path);
  const api = fakeApi([preferenceRoutes]);
  render(
    <WithConsole me={meOf(permissions)} client={api.client} history={history}>
      {children}
      <Toasts />
    </WithConsole>,
  );
  return { history, api };
}

const schema = z.object({ name: z.string().trim().min(2, 'At least 2 letters'), age: z.coerce.number().int().min(0) });
type Values = z.infer<typeof schema>;

function NameForm({ onSave }: { onSave: (v: Values) => void }): ReactNode {
  const form = useZodForm<Values>(schema as unknown as z.ZodType<Values>, { name: '', age: 0 });
  return (
    <Form form={form} onSubmit={onSave}>
      <Input label="Name" value={form.values.name} error={form.errors.name} onChange={(e) => form.set('name', e.target.value)} />
      <Input label="Age" value={String(form.values.age)} error={form.errors.age} onChange={(e) => form.set('age', e.target.value as unknown as number)} />
    </Form>
  );
}

describe('zod forms and the leave guard', () => {
  it('shows the schema errors under the fields and submits the parsed values', async () => {
    const saved: Values[] = [];
    wrap(<NameForm onSave={(v) => saved.push(v)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('At least 2 letters')).toBeTruthy();
    expect(saved).toEqual([]);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ann' } });
    fireEvent.change(screen.getByLabelText('Age'), { target: { value: '41' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toEqual([{ name: 'Ann', age: 41 }]));
  });

  it('asks before it leaves a dirty form, and stays on Cancel', async () => {
    const { history } = wrap(<NameForm onSave={() => undefined} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Bo' } });
    let left: Promise<boolean> | undefined;
    act(() => {
      left = history.navigate('/elsewhere');
    });
    const dialog = await screen.findByRole('alertdialog', { name: 'Unsaved changes' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await left).toBe(false);
    expect(history.location().pathname).toBe('/form');
    expect(dialog.isConnected).toBe(false);
    act(() => {
      left = history.navigate('/elsewhere');
    });
    await screen.findByRole('alertdialog', { name: 'Unsaved changes' });
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(await left).toBe(true);
    expect(history.location().pathname).toBe('/elsewhere');
  });

  it('does not ask for a clean form, and a search change never asks', async () => {
    const { history } = wrap(<NameForm onSave={() => undefined} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Bo' } });
    let done: boolean | undefined;
    await act(async () => {
      done = await history.navigate('/form?tab=2');
    });
    expect(done).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('data hooks', () => {
  it('usePoll keeps the last good answer through a failed read, and refreshAll reads again', async () => {
    let n = 0;
    let fail = false;
    function Count(): ReactNode {
      const poll = usePoll(async () => {
        if (fail) throw new Error('down');
        n += 1;
        return n;
      }, null);
      return (
        <p>
          value {poll.data ?? '-'} {poll.error ? `error ${poll.error.message}` : ''}
        </p>
      );
    }
    wrap(<Count />);
    expect(await screen.findByText(/value 1/)).toBeTruthy();
    act(() => refreshAll());
    expect(await screen.findByText(/value 2/)).toBeTruthy();
    fail = true;
    act(() => refreshAll());
    expect(await screen.findByText(/value 2 error down/)).toBeTruthy();
  });

  it('useWrite toasts the result and maps a refusal code to a sentence', async () => {
    const results: unknown[] = [];
    function Writer({ fails }: { fails: boolean }): ReactNode {
      const write = useWrite(
        async (v: string) => {
          if (fails) throw new ConsoleApiError(409, 'rbac.role.exists', 'exists');
          return v;
        },
        { onDone: (r) => results.push(r), refusals: { 'rbac.role.exists': 'That slug is taken.' } },
      );
      return (
        <button type="button" onClick={() => void write.run('ok')}>
          write
        </button>
      );
    }
    wrap(<Writer fails={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'write' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(results).toEqual(['ok']);
    cleanup();
    wrap(<Writer fails />);
    fireEvent.click(screen.getByRole('button', { name: 'write' }));
    expect((await screen.findByRole('alert')).textContent).toContain('That slug is taken.');
  });
});

describe('dashboard widgets', () => {
  const Plain = (): ReactNode => <p>plain body</p>;
  const widgets = [
    defineWidget({ id: 'one', title: 'One', component: Plain }),
    defineWidget({ id: 'two', title: 'Two', permission: 'audit.read', component: Plain }),
    defineWidget({ id: 'three', title: 'Three', module: 'approvals', component: Plain }),
    defineWidget({ id: 'four', title: 'Four', component: Plain }),
  ];

  it('shows the widgets the operator may see and saves the layout', async () => {
    const { api } = wrap(
      <WidgetContext.Provider value={widgets}>
        <WidgetBoard />
      </WidgetContext.Provider>,
      '/',
      ['console.enter'],
    );
    await waitFor(() => expect(document.querySelectorAll('[data-widget]').length).toBe(2));
    expect([...document.querySelectorAll('[data-widget]')].map((e) => e.getAttribute('data-widget'))).toEqual(['one', 'four']);
    expect(MODULES).not.toContain('approvals');
    fireEvent.click(screen.getByRole('button', { name: 'Edit layout' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move Four up' }));
    await waitFor(() => expect([...document.querySelectorAll('[data-widget]')].map((e) => e.getAttribute('data-widget'))).toEqual(['four', 'one']));
    fireEvent.click(screen.getByRole('checkbox', { name: 'One' }));
    await waitFor(() => expect(document.querySelectorAll('[data-widget]').length).toBe(1));
    const last = api.calls.filter((c) => c.method === 'PUT' && c.path === '/preferences/dashboard.layout').at(-1);
    expect(last?.body).toEqual({ value: { order: ['four', 'one'], hidden: ['one'] } });
  });

  it('refuses a bad widget id', () => {
    expect(() => defineWidget({ id: 'Bad Id', title: 'x', component: Plain })).toThrow(/not valid/);
  });
});

describe('review components', () => {
  it('uses the component of the kind, else the JSON view', () => {
    const Custom = ({ request }: { request: { payload: unknown } }): ReactNode => <p>custom {(request.payload as { postId: string }).postId}</p>;
    function Show({ kind }: { kind: string }): ReactNode {
      const C = useReviewComponent(kind);
      return <C request={{ id: '1', kind, payload: { postId: 'p9' }, state: 'pending', requestedBy: 'u', createdAt: '' }} />;
    }
    render(
      <ReviewContext.Provider value={[defineReview('articles.publish', Custom)]}>
        <Show kind="articles.publish" />
        <Show kind="other.kind" />
      </ReviewContext.Provider>,
    );
    expect(screen.getByText('custom p9')).toBeTruthy();
    expect(screen.getByText(/"postId": "p9"/)).toBeTruthy();
  });
});

describe('@launchwrighthq/console/react', () => {
  it('exports the discovery, section, redirect, bulk and sign-in parts that the virtual page module and the README name', async () => {
    const consoleReact = (await import('../../../src/react/index.mts')) as Record<string, unknown>;
    const names = [
      'discoveredPages',
      'sectionPages',
      'consoleRedirects',
      'BulkBar',
      'ConsoleSignIn',
      'createConsoleSignInClient',
      'nextPath',
      'signInHref',
      'signInFailure',
      'consolePage',
    ] as const;
    expect(names.filter((n) => typeof consoleReact[n] !== 'function')).toEqual([]);
  });
});
