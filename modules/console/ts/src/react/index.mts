// @launchwrighthq/console/react: the React 19 console. Shell, own router, kit on top of
// `@launchwrighthq/ui/react`, and the generic pages keyed by module. No SSR.
export { ConsoleApp, type ConsoleAppProps, type ConsoleEnterRoute, type ConsoleSignInRoute, type ConsoleSignOut } from './services/app.tsx';
export type { ConsoleBrand, ConsoleBrandOption } from './services/brand.tsx';
export { browserFragment, ConsoleEnter, type ConsoleEnterClient, type ConsoleEnterProps, ENTER_PATH, type FragmentSource, fragmentToken } from './services/enter.tsx';
export { browserReturnStore, rememberReturn, RETURN_KEY, RETURN_MAX_AGE_MS, type ReturnOptions, type ReturnStore, returnPath } from './services/enter-return.mts';
export { HeaderCounter, type HeaderCounterProps, HeaderItemContext, type HeaderItemDef, HeaderItems, LastUpdate } from './services/header-items.tsx';
export { type BulkAction, BulkBar, type BulkBarProps } from './services/bulk-bar.tsx';
export { type RowSelection, useRowSelection } from './services/grid-selection.tsx';
export { discoveredPages, type PageFile, pageModuleOf } from './services/page-discovery.mts';
export { fillPath, sectionOf, sectionPages, type SectionTab, sectionTabs, splitOptional } from './services/page-sections.tsx';
export { consoleRedirects, redirectTarget } from './services/redirects.tsx';
export { ConsoleSignIn, type ConsoleSignInProps } from './services/sign-in.tsx';
export {
  type ConsoleSignInClient,
  type ConsoleSignInClientOptions,
  type ConsoleSignInOptions,
  cookieValue,
  createConsoleSignInClient,
  type DefaultConsoleSignInClient,
  type PasswordStep,
  type TotpProof,
} from './services/sign-in-client.mts';
export { nextPath, SIGN_IN_PATH, signInFailure, type SignInFailure, signInHref } from './services/sign-in-route.mts';
export { CONSOLE_CSRF, ConsoleApiError, type ConsoleClient, type ConsoleClientOptions, type ConsoleFile, createConsoleClient, type Query, RELEASE_HEADER, type RequestOptions } from './services/client.mts';
export { type Confirm, ConfirmProvider, type ConfirmRequest, useConfirm } from './services/confirm.tsx';
export { ConsoleContext, type ConsoleContextValue, useCan, useConsole } from './services/context.tsx';
export {
  type Change,
  type ChartRow,
  changeOf,
  FUNNEL_MIN_EDGE,
  FUNNEL_ZERO_EDGE,
  funnelNarrows,
  funnelSegment,
  type FunnelShape,
  funnelShapes,
  shareText,
} from './services/chart-geometry.mts';
export { type AudienceCardDef, AudienceCardContext, type AudienceCardProps } from './services/audience-cards.tsx';
export { BarList, type BarListProps, type BarRow, type BarTone, shareLabel } from './services/bar-list.tsx';
export {
  axisTicks,
  CHART_COLORS,
  ChartFrame,
  type ChartFrameProps,
  type ChartLine,
  type ChartMark,
  type ChartSeries,
  type ChartSpan,
  Compare,
  type CompareProps,
  fillSpan,
  type RangePollOptions,
  RangeSelect,
  type RangeSelectProps,
  ShareFigure,
  type ShareFigureProps,
  Sparkline,
  type SparklineProps,
  StackedBars,
  type StackedBarsProps,
  StatStrip,
  type StatStripCell,
  type StatStripProps,
  type TimeFormat,
  TimeSeries,
  type TimeSeriesProps,
  tickText,
  timeText,
  type TooltipNote,
  useRangePoll,
  type ValueFormat,
} from './services/charts.tsx';
export { type Counter, CounterGroup, type CounterGroupProps } from './services/counter-group.tsx';
export { FUNNEL_VERTICAL_BELOW, FunnelChart, type FunnelChartProps, type FunnelStep } from './services/funnel-chart.tsx';
export { WORLD_MAP_HEIGHT, WORLD_MAP_WIDTH } from './services/world-map-size.mts';
export { type ConsoleRange, isConsoleRange, RANGES, type RangeSpan, rangeSpan, type Span, startOfUtcDay } from './services/ranges.mts';
export { CONSOLE_CSS } from './services/css.mts';
export { clearPollCache, type Poll, type PollOptions, refreshAll, useLastAnswer, usePoll, useRefreshing, useWrite, type Write, type WriteOptions } from './services/data.mts';
export {
  DataGrid,
  type DataGridCommonProps,
  type DataGridProps,
  type DataGridRowsProps,
  type DataGridSourceProps,
  type GridColumn,
  type GridFilter,
  type GridPage,
  type GridQuery,
} from './services/data-grid.tsx';
export {
  CellLines,
  CUT_TOOLTIP_MS,
  CutText,
  type CutTextProps,
  PersonCell,
  type PersonCellProps,
  type PillTone,
  StatePill,
  TimeCell,
  type TimeCellProps,
} from './services/grid-cells.tsx';
export { type FilterChip, FilterChips, type FilterChipsProps } from './services/filter-chips.tsx';
export { PAGE_SIZES, pageSizeKey } from './services/grid-pager.tsx';
export { type RowAction } from './services/grid-row-actions.tsx';
export { LoadFailure, type LoadFailureProps, ReadFailure, type ReadFailureProps } from './services/load-failure.tsx';
export { SEARCH_KEY, staticPage, staticRows } from './services/grid-static.mts';
export { SEARCH_DEBOUNCE_MS } from './services/grid-toolbar.tsx';
export { ACTIONS_WIDTH, columnWidths, KIND_MIN_WIDTH, TEXT_MAX_WIDTH, type WidthSpec } from './services/grid-widths.mts';
export { EndpointGrid, type EndpointGridProps, gridQuery } from './services/endpoint-grid.tsx';
export { Form, type FormProps, useZodForm, type ZodForm } from './services/form.tsx';
export { FormDialog, type FormDialogProps, FormSheet, type FormSheetProps, SheetForm, type SheetFormProps, SheetStep, type SheetStepProps } from './services/form-dialog.tsx';
export {
  ChipMultiPicker,
  type ChipMultiPickerProps,
  type ChipOption,
  ChipPicker,
  type ChipPickerProps,
  type FormControlProps,
  FormField,
  type FormFieldProps,
  FormLayout,
  type FormLayoutProps,
  FormSection,
  type FormSectionProps,
  StickyFooter,
} from './services/form-layout.tsx';
export { DateField, type DateFieldProps } from './services/date-field.tsx';
export { type CalendarDay, type CalendarMonth, monthGrid, splitDateValue } from './services/date-grid.mts';
export { checkJson, type JsonCheck, JsonEditor, type JsonEditorProps, type TypedField, TypedFields, type TypedFieldsProps } from './services/json-editor.tsx';
export { PhonePreview, type PhonePreviewProps } from './services/phone-preview.tsx';
export { CELL_KINDS, type CellFormat, type CellKind, formatCell, isBlank, NUMERIC_KINDS, numberOf, shortId } from './services/cell-format.mts';
export { type CellOptions, renderCell } from './services/cells.tsx';
export {
  applyLayout,
  clampWidth,
  COLUMN_WIDTH,
  withWidth,
  type ColumnLayout,
  type GridSort,
  type GridState,
  type GridStateOptions,
  isColumnLayout,
  nextSort,
  readGridState,
  type SortDir,
  withFilter,
  writeGridState,
} from './services/grid-state.mts';
export { EN, english, format, type Translate } from './services/i18n.mts';
export { ConsoleKitError } from './services/kit-error.mts';
export { checkIcon, type ConsoleIconName, Icon, ICON_ALIASES, ICON_NAMES, ICONS, isConsoleIcon, lucideName } from './services/icons.tsx';
export { CONSOLE_TOP_ENTRIES, TOP_GROUPS, type TopEntry, type TopEntryPage, topEntry } from './services/top-entries.mts';
export { useUnsavedChanges, useUnsavedClose } from './services/leave-guard.tsx';
export {
  type ConsolePageInput,
  type ConsolePageMeta,
  type ConsolePageModule,
  consolePage,
  type ConsoleTab,
  type NavCount,
  type NavMeta,
  type NavTabMeta,
  OPERATOR_KIND,
  type PageEntry,
  type PageScope,
} from './services/page.mts';
export { HeaderSlot, HeaderSlotContext, PageActions, PageActionsContext, type PageActionsSlot, type PageCrumb, type PageHead, PageHeadContext } from './services/page-actions.tsx';
export { ActionButton, type ActionButtonProps, PageHeader, type PageHeaderProps, PrimaryAction, type PrimaryActionProps } from './services/page-header.tsx';
export { activeNavItem, crumbTrail, type NavLocation, navParentOf } from './services/nav-active.mts';
export { NAV_COUNT_MS, OperatorFooter, RAIL_QUERY, Sidebar, SIDEBAR_CLOSED_KEY, SIDEBAR_ID, SIDEBAR_OPEN_KEY, SIDEBAR_RAIL_KEY, type SidebarProps, useSidebarRail } from './services/sidebar.tsx';
export { isMissingEndpoint, PendingModule } from './services/pending.tsx';
export { type PreferenceState, usePreference } from './services/preferences.mts';
export { defineReview, JsonReview, type ReviewComponent, ReviewContext, type ReviewProps, useReviewComponent } from './services/review.tsx';
export {
  buildRouteTable,
  type ConsoleRoute,
  DEFAULT_GROUP_ORDER,
  exclusion,
  type KindFilter,
  landingPath,
  type NavEntry,
  type NavGroup,
  type NavItem,
  type NavParent,
  resolveRoute,
  type RouteTable,
  type RouteTableInput,
} from './services/route-table.mts';
export {
  type Blocker,
  type BrowserHistoryOptions,
  type ConsoleHistory,
  type ConsoleLocation,
  createBrowserHistory,
  createMemoryHistory,
  Link,
  type LinkProps,
  matchPath,
  type NavigateOptions,
  RouteParams,
  RouterProvider,
  useBlocker,
  useHistory,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from './services/router.tsx';
export { createStaleBundleReload, isStaleChunk, type StaleBundleOptions, type StaleBundleReload } from './services/stale-bundle.mts';
export {
  EnvironmentBadge,
  environmentTone,
  ImpersonationBanner,
  type ImpersonationBannerProps,
  isBundleStale,
  NotFound,
  ReleaseToast,
  Shell,
  type ShellProps,
  type TenantOption,
  type TenantSwitch,
  TenantSwitchContext,
  type TenantSwitchState,
  useTenantSwitch,
} from './services/shell.tsx';
export {
  type DashboardLayout,
  DASHBOARD_LAYOUT_KEY,
  defineWidget,
  isDashboardLayout,
  visibleWidgets,
  WidgetBoard,
  type WidgetChoice,
  widgetChoice,
  WidgetContext,
  type WidgetDef,
  type WidgetFilter,
  type WidgetInput,
  type WidgetProps,
} from './services/widgets.tsx';
export { useWidgetData, widgetData, WidgetFrame, type WidgetFrameProps } from './services/widget-frame.tsx';
export { defineUserTab, UserTabContext, type UserTabDef, type UserTabInput, visibleUserTabs } from './services/user-tabs.tsx';
export { canReadPeople, lookupPeople, type Person } from '../console/shared/people.mts';
export { GENERIC_MODULES, GENERIC_USER_TABS, GENERIC_WIDGETS, genericPages, SHARED_PAGES } from '../console/catalogue.mts';
export type { Me } from '../services/wire.mts';
