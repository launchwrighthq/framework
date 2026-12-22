import { beforeEach, describe, expect, it, vi } from 'vitest';
import { h, patch } from '../../../../src/html/services/view.mts';

let host: HTMLElement;

beforeEach(() => {
  host = document.createElement('div');
});

describe('patch', () => {
  it('keeps the element of a key when an earlier one goes', () => {
    const list = (...ids: string[]) => ids.map((key) => h('p', { key }, [key]));
    patch(host, list('a', 'b', 'c'));
    const [, b, c] = host.children;
    patch(host, list('b', 'c', 'd'));
    expect([...host.children].map((el) => el.textContent)).toEqual(['b', 'c', 'd']);
    expect([host.children[0], host.children[1]]).toEqual([b, c]);
  });

  it('replaces an element of another tag and drops an attribute that is gone', () => {
    patch(host, [h('button', { disabled: true, 'aria-pressed': false }, ['Save'])]);
    expect(host.innerHTML).toBe('<button disabled="" aria-pressed="false">Save</button>');
    patch(host, [h('button', { disabled: false }, ['Save'])]);
    expect(host.innerHTML).toBe('<button>Save</button>');
    patch(host, [h('a', { href: '/' }, ['Home']), null, 'x']);
    expect(host.innerHTML).toBe('<a href="/">Home</a>x');
  });

  it('calls the handler of the newest draw once', () => {
    const [first, second] = [vi.fn(), vi.fn()];
    patch(host, [h('button', {}, [], { click: first })]);
    patch(host, [h('button', {}, [])]);
    patch(host, [h('button', {}, [], { click: second })]);
    host.querySelector('button')?.click();
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
  });

  it('selects the option of the value after the options are in place', () => {
    const select = (value: string) => h('select', { value }, ['a', 'b'].map((id) => h('option', { value: id }, [id])));
    patch(host, [select('b')]);
    expect(host.querySelector('select')?.value).toBe('b');
    patch(host, [select('a')]);
    expect(host.querySelector('select')?.value).toBe('a');
  });
});
