import { COLOR_ROLES } from '@launchwrighthq/ui/theme';
import { describe, expect, it } from 'vitest';
import { WIDGET_CSS } from '../../../../src/react/services/widget-css.mts';

describe('WIDGET_CSS', () => {
  it('makes the frame a named size container', () => {
    expect(WIDGET_CSS).toContain('.lw-console-widget-frame { container: lw-console-widget / inline-size;');
  });

  it('moves the head controls to a second row below 480 px of frame width', () => {
    const narrow = WIDGET_CSS.slice(WIDGET_CSS.indexOf('@container lw-console-widget (width < 480px) {'));
    expect(narrow).toContain('.lw-console-widget-head .lw-section-head__layout { grid-template-columns: minmax(0, 1fr); grid-template-areas: "line" "description" "actions"; }');
  });

  it('centres the narrow menu trigger on the title line under the card padding', () => {
    // The kit card rule of the console sets 20 px of padding; the h3 title line is 16 px at 1.25; the trigger is 32 px.
    const padding = 20;
    const titleLine = 16 * 1.25;
    const trigger = 32;
    expect(WIDGET_CSS).toContain('.lw-console-widget-frame { container: lw-console-widget / inline-size; position: relative; gap: 12px; padding: 20px; }');
    expect(WIDGET_CSS).toContain(`.lw-console-widget-head .lw-console-widget-menu { position: absolute; top: ${padding + titleLine / 2 - trigger / 2}px; right: 20px; }`);
  });

  it('names only colour roles that the token pipeline declares', () => {
    const roles = new Set<string>(COLOR_ROLES);
    const used = [...new Set((WIDGET_CSS.match(/--lw-color-[a-z0-9-]+/g) ?? []).map((v) => v.slice('--lw-color-'.length)))];
    expect(used.filter((role) => !roles.has(role))).toEqual([]);
  });
});
