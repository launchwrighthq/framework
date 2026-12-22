// The stylesheet of the console, in one part per page family. Each part reads the `--lw-*` variables of
// the theme CSS, so the console follows the brand colours in light and dark. A component imports the
// file of its part (css/<name>.css), so a bundle holds the rules of the components it uses.
import { BAR_LIST_CSS } from './bar-list-css.mts';
import { BOARD_CSS } from './board-css.mts';
import { CELL_CSS } from './cell-css.mts';
import { CHART_CSS } from './chart-css.mts';
import { CHART_AXIS_CSS } from './chart-axis-css.mts';
import { CHIPS_CSS } from './chips-css.mts';
import { DATE_FIELD_CSS } from './date-field-css.mts';
import { FORM_CSS } from './form-css.mts';
import { GRID_CSS } from './grid-css.mts';
import { PAGE_CSS, PAGE_KIT_CSS } from './page-css.mts';
import { PHONE_CSS } from './phone-css.mts';
import { READ_CSS } from './read-css.mts';
import { REALTIME_CSS } from './realtime-css.mts';
import { ROW_MENU_CSS } from './row-menu-css.mts';
import { SCREEN_CSS } from './screen-css.mts';
import { SETTING_CSS } from './setting-css.mts';
import { SHELL_CSS } from './shell-css.mts';
import { SIDEBAR_CSS } from './sidebar-css.mts';
import { STAT_STRIP_CSS } from './stat-strip-css.mts';
import { WIDGET_CSS } from './widget-css.mts';
import { WORLD_MAP_CSS } from './world-map-css.mts';

/** One part of the console stylesheet. */
export interface ConsoleCssPart {
  /** The name of its file in `css/`, without `.css`. */
  readonly name: string;
  /** The rules, in no cascade layer. */
  readonly css: string;
  /** The rules that go into the kit layer, because a state rule of the kit must win over them. */
  readonly kit?: string;
}

/** The parts that `ConsoleApp` loads itself, so a page may use a class of them with no import. */
export const APP_CSS_PARTS: readonly string[] = ['sidebar', 'shell', 'page', 'read', 'screen'];

/** The parts of the console stylesheet, in the order of CONSOLE_CSS. */
export const CONSOLE_CSS_PARTS: readonly ConsoleCssPart[] = [
  { name: 'sidebar', css: SIDEBAR_CSS },
  { name: 'shell', css: SHELL_CSS },
  { name: 'page', css: PAGE_CSS, kit: PAGE_KIT_CSS },
  { name: 'read', css: READ_CSS },
  { name: 'screen', css: SCREEN_CSS },
  { name: 'cell', css: CELL_CSS },
  { name: 'row-menu', css: ROW_MENU_CSS },
  { name: 'chips', css: CHIPS_CSS },
  { name: 'grid', css: GRID_CSS },
  { name: 'form', css: FORM_CSS },
  { name: 'date-field', css: DATE_FIELD_CSS },
  { name: 'board', css: BOARD_CSS },
  { name: 'widget', css: WIDGET_CSS },
  { name: 'setting', css: SETTING_CSS },
  { name: 'chart', css: `${CHART_CSS}${STAT_STRIP_CSS}` },
  { name: 'chart-axis', css: CHART_AXIS_CSS },
  { name: 'bar-list', css: BAR_LIST_CSS },
  { name: 'world-map', css: WORLD_MAP_CSS },
  { name: 'realtime', css: REALTIME_CSS },
  { name: 'phone', css: PHONE_CSS },
];

/** Every console rule as one string, in no cascade layer, for a page that adds a `<style>` element. The components bring their own rules, so a bundled console needs no copy. */
export const CONSOLE_CSS = CONSOLE_CSS_PARTS.map((part) => `${part.kit ?? ''}${part.css}`).join('');
