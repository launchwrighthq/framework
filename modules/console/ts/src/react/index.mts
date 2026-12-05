// @launchwrighthq/console/react: the React 19 console. Shell, own router, kit on top of
// `@launchwrighthq/ui/react`, and the generic pages keyed by module. No SSR.
export { ConsoleApp, type ConsoleAppProps, type ConsoleSignInRoute, type ConsoleSignOut } from './services/app.tsx';
export { HeaderItemContext, type HeaderItemDef, HeaderItems } from './services/header-items.tsx';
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
export { CONSOLE_CSRF, ConsoleApiError, type ConsoleClient, type ConsoleClientOptions, createConsoleClient, type Query, RELEASE_HEADER, type RequestOptions } from './services/client.mts';
export { type Confirm, ConfirmProvider, type ConfirmRequest, useConfirm } from './services/confirm.tsx';
export { ConsoleContext, type ConsoleContextValue, useCan, useConsole } from './services/context.tsx';
export {
  type BarSegment,
  type Change,
  type ChartRow,
  changeOf,
  type Domain,
  domainOf,
  FUNNEL_MIN_EDGE,
  FUNNEL_ZERO_EDGE,
  funnelNarrows,
  type FunnelShape,
  funnelShapes,
  linePath,
  shareText,
  stackedBars,
} from './services/chart-geometry.mts';
export {
  CHART_COLORS,
  ChartFrame,
  type ChartFrameProps,
  type ChartSeries,
  Compare,
  type CompareProps,
  type RangePollOptions,
  RangeSelect,
  type RangeSelectProps,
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
  useRangePoll,
  type ValueFormat,
} from './services/charts.tsx';
export { type Counter, CounterGroup, type CounterGroupProps } from './services/counter-group.tsx';
export { FunnelChart, type FunnelChartProps, type FunnelStep } from './services/funnel-chart.tsx';
export { type ConsoleRange, isConsoleRange, RANGES, type RangeSpan, rangeSpan, type Span, startOfUtcDay } from './services/ranges.mts';
export { CONSOLE_CSS } from './services/css.mts';
export { clearPollCache, type Poll, type PollOptions, refreshAll, usePoll, useWrite, type Write, type WriteOptions } from './services/data.mts';
export { DataGrid, type DataGridProps, type GridColumn, type GridFilter, type GridPage, type GridQuery } from './services/data-grid.tsx';
export { EndpointGrid, type EndpointGridProps, gridQuery } from './services/endpoint-grid.tsx';
export { Form, type FormProps, useZodForm, type ZodForm } from './services/form.tsx';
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
export { Icon, ICONS } from './services/icons.tsx';
export { useUnsavedChanges } from './services/leave-guard.tsx';
export {
  type ConsolePageInput,
  type ConsolePageMeta,
  type ConsolePageModule,
  consolePage,
  type ConsoleTab,
  type NavMeta,
  type PageEntry,
  type PageScope,
} from './services/page.mts';
export { isMissingEndpoint, PendingModule } from './services/pending.tsx';
export { type PreferenceState, usePreference } from './services/preferences.mts';
export { defineReview, JsonReview, type ReviewComponent, ReviewContext, type ReviewProps, useReviewComponent } from './services/review.tsx';
export {
  buildRouteTable,
  type ConsoleRoute,
  DEFAULT_GROUP_ORDER,
  exclusion,
  type NavGroup,
  type NavItem,
  resolveRoute,
  type RouteTable,
  type RouteTableInput,
} from './services/route-table.mts';
export {
  type Blocker,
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
  isBundleStale,
  NotFound,
  ReleaseToast,
  Shell,
  type ShellProps,
  Sidebar,
  type TenantOption,
  type TenantSwitch,
  TenantSwitchContext,
  type TenantSwitchState,
  useTenantSwitch,
} from './services/shell.tsx';
export { DASHBOARD_LAYOUT_KEY, defineWidget, visibleWidgets, WidgetBoard, WidgetContext, type WidgetDef, type WidgetInput } from './services/widgets.tsx';
export { defineUserTab, UserTabContext, type UserTabDef, type UserTabInput, visibleUserTabs } from './services/user-tabs.tsx';
export { GENERIC_MODULES, GENERIC_USER_TABS, GENERIC_WIDGETS, genericPages, SHARED_PAGES } from '../console/catalogue.mts';
export type { Me } from '../services/wire.mts';
