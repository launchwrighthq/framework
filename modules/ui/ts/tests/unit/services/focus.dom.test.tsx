import { afterEach, describe, expect, it } from 'vitest';
import { startControl } from '../../../src/services/focus.mts';

/** The id of the start control of a panel with this content. */
function startOf(html: string): string | undefined {
  document.body.innerHTML = `<div id="panel">${html}</div>`;
  return startControl(document.getElementById('panel') as HTMLElement)?.id;
}

afterEach(() => document.body.replaceChildren());

describe('startControl', () => {
  it('gives the first field of the panel, else its first control', () => {
    expect(startOf('<button id="help"></button><input id="host">')).toBe('host');
    expect(startOf('<button id="help"></button><button id="next"></button>')).toBe('help');
  });

  it('gives the first control of the marked fields', () => {
    expect(startOf('<button id="close"></button><div data-autofocus="true"><input id="host"></div>')).toBe('host');
  });

  it('passes over an info button, unless it is the only control', () => {
    expect(startOf('<button id="info" data-autofocus="false"></button><input id="host">')).toBe('host');
    expect(startOf('<button id="info" data-autofocus="false"></button>')).toBe('info');
  });

  it('gives a control of the panel when the marked fields have none', () => {
    expect(startOf('<button id="close"></button><div data-autofocus="true"></div>')).toBe('close');
  });

  it('gives nothing for a panel with no control', () => {
    expect(startOf('<p>Done</p>')).toBeUndefined();
  });
});
