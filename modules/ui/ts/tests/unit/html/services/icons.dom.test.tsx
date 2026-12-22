import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { icons } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { icon, type IconName, ICONS } from '../../../../src/html/services/icons.mts';
import { render } from '../../../../src/html/services/view.mts';
import { outline } from '../../../support/html.mts';

const lucideName = (name: string): string => name.replace(/(?:^|-)(\w)/g, (_, letter: string) => letter.toUpperCase());

describe('icon', () => {
  it('draws the shapes of lucide-react for every name', () => {
    for (const name of Object.keys(ICONS) as IconName[]) {
      const component = icons[lucideName(name) as keyof typeof icons];
      const holder = document.createElement('div');
      holder.innerHTML = renderToStaticMarkup(createElement(component, { 'aria-hidden': 'true' }));
      expect(outline(render(icon(name))), name).toBe(outline(holder.firstElementChild as Element));
    }
  });
});
