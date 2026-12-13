import { COLOR_ROLES } from '@launchwrighthq/ui';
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

  it('names only colour roles that the token pipeline declares', () => {
    const roles = new Set<string>(COLOR_ROLES);
    const used = [...new Set((WIDGET_CSS.match(/--lw-color-[a-z0-9-]+/g) ?? []).map((v) => v.slice('--lw-color-'.length)))];
    expect(used.filter((role) => !roles.has(role))).toEqual([]);
  });
});
