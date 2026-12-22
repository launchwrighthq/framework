// `data-lw="tabs"`: a tab list and one panel for each tab, in the same order.
import { type TabsMachineItem, TabsMachine } from '../../services/machines/tabs.mts';
import { overflowSide, revealSelected, scrollTabs, type TabOverflow, watchOverflow } from '../../services/tab-scroll.mts';
import { icon } from './icons.mts';
import { type Binder, classesOf, idOf, KitMarkupError, part, uniqueId } from './markup.mts';
import { h, render, setAttributes } from './view.mts';

const k = classesOf('tabs');

/** The detail of `lw:change`: the `data-lw-value` of the tab, else its id. */
export interface TabsChange {
  value: string;
}

function scrollButton(list: HTMLElement, side: 'start' | 'end'): HTMLElement {
  return render(
    h('button', { type: 'button', class: k('scroll'), 'data-side': side, 'aria-hidden': 'true', tabindex: -1 }, [icon(side === 'start' ? 'chevron-left' : 'chevron-right')], {
      click: () => scrollTabs(list, side),
    }),
  );
}

/** Ties each tab to its panel. The place of a tab is its id in the machine. */
function linkTabs(tabs: readonly HTMLElement[], panels: readonly HTMLElement[]): void {
  const base = uniqueId();
  tabs.forEach((tab, index) => {
    const panel = panels[index] as HTMLElement;
    setAttributes(tab, { role: 'tab', 'aria-controls': idOf(panel, `${base}-panel-${index}`) });
    setAttributes(panel, { role: 'tabpanel', tabindex: 0, 'aria-labelledby': idOf(tab, `${base}-tab-${index}`) });
  });
}

export const bindTabs: Binder = (root) => {
  const list = part(root, '.lw-tabs__list');
  const tabs = [...list.querySelectorAll<HTMLElement>(':scope > .lw-tabs__tab')];
  const panels = [...root.querySelectorAll<HTMLElement>(':scope > .lw-tabs__panel')];
  if (tabs.length !== panels.length) throw new KitMarkupError(root, `the ${tabs.length} tabs have ${panels.length} panels`);
  const vertical = root.classList.contains('lw-tabs--vertical');
  setAttributes(list, { role: 'tablist', 'aria-orientation': vertical ? 'vertical' : undefined });
  linkTabs(tabs, panels);

  const items = (): TabsMachineItem[] => tabs.map((tab, index) => ({ id: String(index), disabled: tab.hasAttribute('disabled') }));
  const marked = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
  const onChange = (id: string): void => {
    const tab = tabs[Number(id)] as HTMLElement;
    const detail: TabsChange = { value: tab.dataset['lwValue'] ?? tab.id };
    root.dispatchEvent(new CustomEvent('lw:change', { bubbles: true, detail }));
  };
  const m = new TabsMachine(() => ({ items: items(), defaultValue: marked === -1 ? undefined : String(marked), onChange, orientation: vertical ? 'vertical' : 'horizontal' }));

  const showOverflow = (side: TabOverflow | null): void => setAttributes(root, { 'data-overflow': side });
  const draw = (): void => {
    const selected = Number(m.selected());
    tabs.forEach((tab, index) => setAttributes(tab, { 'aria-selected': index === selected, tabindex: index === selected ? 0 : -1 }));
    panels.forEach((panel, index) => setAttributes(panel, { hidden: index !== selected }));
    revealSelected(list);
    showOverflow(overflowSide(list));
  };
  const drawn = root.querySelector(':scope > .lw-tabs__scroll') === null ? [scrollButton(list, 'start'), scrollButton(list, 'end')] : [];
  list.after(...drawn);
  draw();

  const unsubscribe = m.subscribe(draw);
  const unwatch = watchOverflow(list, showOverflow, () => revealSelected(list));
  const off = new AbortController();
  tabs.forEach((tab, index) => tab.addEventListener('click', () => m.select(String(index)), { signal: off.signal }));
  list.addEventListener(
    'keydown',
    (event) => {
      const next = m.key(event.key);
      if (next === null) return;
      event.preventDefault();
      tabs[next]?.focus();
    },
    { signal: off.signal },
  );
  return () => {
    off.abort();
    unwatch();
    unsubscribe();
    for (const button of drawn) button.remove();
  };
};
