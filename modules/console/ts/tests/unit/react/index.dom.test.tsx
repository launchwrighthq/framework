// The kit: zod forms with the leave guard, the confirm dialog, the data hooks, the widget board
// and the review components of the approvals queue.
import { Input } from '@launchwrighthq/ui/react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ConsoleApiError,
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
  type Write,
  WidgetBoard,
  WidgetContext,
} from '../../../src/react/index.mts';
import { fakeApi, meOf, MODULES, preferenceRoutes, Toasts, WithConsole } from '../../support/dom.tsx';

afterEach(() => cleanup());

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

function ActionsForm({ onSave }: { onSave: (v: Values) => void }): ReactNode {
  const form = useZodForm<Values>(schema as unknown as z.ZodType<Values>, { name: 'Ann', age: 41 });
  return (
    <Form
      form={form}
      onSubmit={onSave}
      className="settings"
      actionsClassName="sticky-footer"
      submitWhenClean={false}
      actions={
        <button type="button" onClick={() => form.reset({ name: 'Ann', age: 41 })}>
          Cancel
        </button>
      }
    >
      <Input label="Name" value={form.values.name} error={form.errors.name} onChange={(e) => form.set('name', e.target.value)} />
    </Form>
  );
}

describe('zod forms and the leave guard', () => {
  it('keeps the submit button off while the form is clean, and shows the actions before it with both class names', async () => {
    const saved: Values[] = [];
    wrap(<ActionsForm onSave={(v) => saved.push(v)} />);
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
    const row = submit.parentElement as HTMLElement;
    expect([...(row.closest('form') as HTMLElement).classList]).toEqual(['lw-console-form', 'settings']);
    expect([...row.classList]).toEqual(['lw-console-actions', 'sticky-footer']);
    expect([...row.children].map((el) => el.textContent)).toEqual(['Cancel', 'Save']);
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Bo' } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Bea' } });
    fireEvent.click(submit);
    await waitFor(() => expect(saved).toEqual([{ name: 'Bea', age: 41 }]));
  });

  it('keeps the submit button on for a clean form by default', () => {
    wrap(<NameForm onSave={() => undefined} />);
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
    expect([submit.disabled, [...(submit.parentElement as HTMLElement).classList], [...(submit.closest('form') as HTMLElement).classList]]).toEqual([false, ['lw-console-actions'], ['lw-console-form']]);
  });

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

  it('useWrite keeps a refusal out of the toasts with toastErrors false, and clears its sentence on the next run', async () => {
    const answers: Array<{ resolve(): void; reject(err: Error): void }> = [];
    function Writer(): ReactNode {
      const write = useWrite(() => new Promise<void>((resolve, reject) => answers.push({ resolve, reject })), { toastErrors: false, refusals: { 'rbac.role.exists': 'That slug is taken.' } });
      return (
        <>
          <button type="button" onClick={() => void write.run()}>
            write
          </button>
          <output>{write.errorText ?? 'no error'}</output>
        </>
      );
    }
    wrap(<Writer />);
    const button = screen.getByRole('button', { name: 'write' });
    fireEvent.click(button);
    await act(async () => answers[0]?.reject(new ConsoleApiError(409, 'rbac.role.exists', 'exists')));
    expect(screen.getByText('That slug is taken.').tagName).toBe('OUTPUT');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(button);
    expect(await screen.findByText('no error')).toBeTruthy();
    await act(async () => answers[1]?.reject(new Error('the network is down')));
    expect(screen.getByText(/the network is down/).tagName).toBe('OUTPUT');
  });

  it('useWrite toasts a refusal that comes after the overlay closed', async () => {
    const answers: Array<(err: Error) => void> = [];
    function Writer(): ReactNode {
      const [open, setOpen] = useState(true);
      const write = useWrite(() => new Promise<void>((_resolve, reject) => answers.push(reject)), { toastErrors: !open });
      return (
        <>
          <button type="button" onClick={() => void write.run()}>
            write
          </button>
          <button type="button" onClick={() => setOpen(false)}>
            close
          </button>
        </>
      );
    }
    wrap(<Writer />);
    fireEvent.click(screen.getByRole('button', { name: 'write' }));
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    await act(async () => answers[0]?.(new Error('the network is down')));
    expect(screen.getByRole('alert').textContent).toContain('the network is down');
  });

  it('useWrite toasts the sentence that done gives from the result and the call arguments', async () => {
    const asked: unknown[][] = [];
    function Writer(): ReactNode {
      const write = useWrite(async (host: string, on: boolean) => (on ? 2 : 0), {
        done: (ended, host, on) => {
          asked.push([ended, host, on]);
          return on ? `${host} is on, ${ended} sessions ended.` : false;
        },
      });
      return (
        <>
          <button type="button" onClick={() => void write.run('shop.example.com', true)}>
            on
          </button>
          <button type="button" onClick={() => void write.run('shop.example.com', false)}>
            off
          </button>
        </>
      );
    }
    wrap(<Writer />);
    fireEvent.click(screen.getByRole('button', { name: 'off' }));
    await waitFor(() => expect(asked).toEqual([[0, 'shop.example.com', false]]));
    fireEvent.click(screen.getByRole('button', { name: 'on' }));
    expect(await screen.findByText('shop.example.com is on, 2 sessions ended.')).toBeTruthy();
    expect(screen.queryByText('Saved.')).toBeNull();
  });
});

describe('useWrite with a key', () => {
  /** A write per row whose answers the test gives one by one. */
  function rowWrites() {
    const calls: Array<{ id: string; resolve(value: string): void; reject(err: Error): void }> = [];
    const write = (id: string): Promise<string> => new Promise<string>((resolve, reject) => calls.push({ id, resolve, reject }));
    return { calls, write };
  }

  function Rows({ write, keyed, onWrite }: { write: (id: string) => Promise<string>; keyed: boolean; onWrite: (w: Write<[string], string>) => void }): ReactNode {
    const w = useWrite(write, keyed ? { key: (id) => id, done: false } : { done: false });
    onWrite(w);
    return (
      <ul>
        {['a', 'b'].map((id) => (
          <li key={id}>
            <button type="button" disabled={w.isBusy(id)} onClick={() => void w.run(id)}>
              check {id}
            </button>
          </li>
        ))}
      </ul>
    );
  }

  const settle = (): Promise<void> => act(async () => void (await Promise.resolve()));

  it('runs two keys together, runs the same key once, and reports the busy state of each key', async () => {
    const { calls, write } = rowWrites();
    let w = undefined as unknown as Write<[string], string>;
    wrap(<Rows write={write} keyed onWrite={(now) => (w = now)} />);
    const [a, b] = [screen.getByRole<HTMLButtonElement>('button', { name: 'check a' }), screen.getByRole<HTMLButtonElement>('button', { name: 'check b' })];
    expect([w.busy, [...w.busyKeys]]).toEqual([false, []]);

    fireEvent.click(a);
    fireEvent.click(b);
    let second: string | undefined = 'unset';
    await act(async () => {
      second = await w.run('a');
    });
    expect(second).toBeUndefined();
    expect(calls.map((c) => c.id)).toEqual(['a', 'b']);
    expect([w.busy, [...w.busyKeys].sort(), w.isBusy('a'), w.isBusy('b'), w.isBusy('c'), a.disabled, b.disabled]).toEqual([true, ['a', 'b'], true, true, false, true, true]);

    calls[0]?.resolve('done a');
    await settle();
    expect([w.busy, [...w.busyKeys], w.isBusy('a'), a.disabled, b.disabled, w.error]).toEqual([true, ['b'], false, false, true, null]);

    calls[1]?.reject(new Error('b failed'));
    await settle();
    expect([w.busy, [...w.busyKeys], w.isBusy('b'), b.disabled, w.error?.message]).toEqual([false, [], false, false, 'b failed']);

    fireEvent.click(a);
    await settle();
    expect(calls.map((c) => c.id)).toEqual(['a', 'b', 'a']);
  });

  it('runs one call at a time without a key, and leaves busyKeys empty', async () => {
    const { calls, write } = rowWrites();
    let w = undefined as unknown as Write<[string], string>;
    wrap(<Rows write={write} keyed={false} onWrite={(now) => (w = now)} />);
    fireEvent.click(screen.getByRole('button', { name: 'check a' }));
    fireEvent.click(screen.getByRole('button', { name: 'check b' }));
    await settle();
    expect([calls.map((c) => c.id), w.busy, [...w.busyKeys], w.isBusy('a')]).toEqual([['a'], true, [], false]);
    calls[0]?.resolve('done');
    await settle();
    expect(w.busy).toBe(false);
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
