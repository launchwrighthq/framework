// The console icons: lucide icons, one import per icon, so a bundle holds only the registered set.
// A name outside the set fails the type check, and `Icon` refuses it at run time.
import Activity from 'lucide-react/icons/activity';
import AppWindow from 'lucide-react/icons/app-window';
import ArrowDown from 'lucide-react/icons/arrow-down';
import ArrowUp from 'lucide-react/icons/arrow-up';
import ArrowUpDown from 'lucide-react/icons/arrow-up-down';
import BadgePercent from 'lucide-react/icons/badge-percent';
import Bell from 'lucide-react/icons/bell';
import Bot from 'lucide-react/icons/bot';
import Brain from 'lucide-react/icons/brain';
import Building2 from 'lucide-react/icons/building-2';
import Calendar from 'lucide-react/icons/calendar';
import ChartColumn from 'lucide-react/icons/chart-column';
import Check from 'lucide-react/icons/check';
import ChevronDown from 'lucide-react/icons/chevron-down';
import ChevronLeft from 'lucide-react/icons/chevron-left';
import ChevronRight from 'lucide-react/icons/chevron-right';
import CircleAlert from 'lucide-react/icons/circle-alert';
import CircleCheck from 'lucide-react/icons/circle-check';
import Clock from 'lucide-react/icons/clock';
import Columns3 from 'lucide-react/icons/columns-3';
import Compass from 'lucide-react/icons/compass';
import Component from 'lucide-react/icons/component';
import Copy from 'lucide-react/icons/copy';
import CreditCard from 'lucide-react/icons/credit-card';
import Download from 'lucide-react/icons/download';
import Ellipsis from 'lucide-react/icons/ellipsis';
import ExternalLink from 'lucide-react/icons/external-link';
import Eye from 'lucide-react/icons/eye';
import File from 'lucide-react/icons/file';
import FileText from 'lucide-react/icons/file-text';
import Filter from 'lucide-react/icons/filter';
import FlaskConical from 'lucide-react/icons/flask-conical';
import Gauge from 'lucide-react/icons/gauge';
import Gift from 'lucide-react/icons/gift';
import Globe from 'lucide-react/icons/globe';
import Handshake from 'lucide-react/icons/handshake';
import Image from 'lucide-react/icons/image';
import Inbox from 'lucide-react/icons/inbox';
import Info from 'lucide-react/icons/info';
import Key from 'lucide-react/icons/key';
import KeyRound from 'lucide-react/icons/key-round';
import Layers from 'lucide-react/icons/layers';
import LayoutDashboard from 'lucide-react/icons/layout-dashboard';
import LayoutGrid from 'lucide-react/icons/layout-grid';
import LayoutTemplate from 'lucide-react/icons/layout-template';
import Link from 'lucide-react/icons/link';
import List from 'lucide-react/icons/list';
import ListChecks from 'lucide-react/icons/list-checks';
import Lock from 'lucide-react/icons/lock';
import LogOut from 'lucide-react/icons/log-out';
import Mail from 'lucide-react/icons/mail';
import Megaphone from 'lucide-react/icons/megaphone';
import Menu from 'lucide-react/icons/menu';
import MessageCircle from 'lucide-react/icons/message-circle';
import MessageSquareWarning from 'lucide-react/icons/message-square-warning';
import Monitor from 'lucide-react/icons/monitor';
import Moon from 'lucide-react/icons/moon';
import PanelLeft from 'lucide-react/icons/panel-left';
import PanelLeftClose from 'lucide-react/icons/panel-left-close';
import Pencil from 'lucide-react/icons/pencil';
import Play from 'lucide-react/icons/play';
import Plug from 'lucide-react/icons/plug';
import Plus from 'lucide-react/icons/plus';
import Radar from 'lucide-react/icons/radar';
import Receipt from 'lucide-react/icons/receipt';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import ScrollText from 'lucide-react/icons/scroll-text';
import Search from 'lucide-react/icons/search';
import Send from 'lucide-react/icons/send';
import ServerCog from 'lucide-react/icons/server-cog';
import Settings from 'lucide-react/icons/settings';
import Shield from 'lucide-react/icons/shield';
import ShieldCheck from 'lucide-react/icons/shield-check';
import SlidersHorizontal from 'lucide-react/icons/sliders-horizontal';
import Smartphone from 'lucide-react/icons/smartphone';
import Sparkles from 'lucide-react/icons/sparkles';
import SquarePlay from 'lucide-react/icons/square-play';
import Sun from 'lucide-react/icons/sun';
import Table from 'lucide-react/icons/table';
import Tag from 'lucide-react/icons/tag';
import TextCursorInput from 'lucide-react/icons/text-cursor-input';
import Ticket from 'lucide-react/icons/ticket';
import Trash2 from 'lucide-react/icons/trash-2';
import TrendingUp from 'lucide-react/icons/trending-up';
import TriangleAlert from 'lucide-react/icons/triangle-alert';
import Upload from 'lucide-react/icons/upload';
import UserCog from 'lucide-react/icons/user-cog';
import UserPlus from 'lucide-react/icons/user-plus';
import UserRound from 'lucide-react/icons/user-round';
import Users from 'lucide-react/icons/users';
import Wallet from 'lucide-react/icons/wallet';
import Webhook from 'lucide-react/icons/webhook';
import X from 'lucide-react/icons/x';
import type { ComponentType, ReactNode, SVGAttributes } from 'react';
import { ConsoleKitError } from './kit-error.mts';

type IconComponent = ComponentType<SVGAttributes<SVGSVGElement> & { size?: number | string; 'data-icon'?: string }>;

/** The lucide names of the set. */
type LucideName =
  | 'activity'
  | 'app-window'
  | 'arrow-down'
  | 'arrow-up'
  | 'arrow-up-down'
  | 'badge-percent'
  | 'bell'
  | 'bot'
  | 'brain'
  | 'building-2'
  | 'calendar'
  | 'chart-column'
  | 'check'
  | 'chevron-down'
  | 'chevron-left'
  | 'chevron-right'
  | 'circle-alert'
  | 'circle-check'
  | 'clock'
  | 'columns-3'
  | 'compass'
  | 'component'
  | 'copy'
  | 'credit-card'
  | 'download'
  | 'ellipsis'
  | 'external-link'
  | 'eye'
  | 'file'
  | 'file-text'
  | 'filter'
  | 'flask-conical'
  | 'gauge'
  | 'gift'
  | 'globe'
  | 'handshake'
  | 'image'
  | 'inbox'
  | 'info'
  | 'key'
  | 'key-round'
  | 'layers'
  | 'layout-dashboard'
  | 'layout-grid'
  | 'layout-template'
  | 'link'
  | 'list'
  | 'list-checks'
  | 'lock'
  | 'log-out'
  | 'mail'
  | 'megaphone'
  | 'menu'
  | 'message-circle'
  | 'message-square-warning'
  | 'monitor'
  | 'moon'
  | 'panel-left'
  | 'panel-left-close'
  | 'pencil'
  | 'play'
  | 'plug'
  | 'plus'
  | 'radar'
  | 'receipt'
  | 'refresh-cw'
  | 'scroll-text'
  | 'search'
  | 'send'
  | 'server-cog'
  | 'settings'
  | 'shield'
  | 'shield-check'
  | 'sliders-horizontal'
  | 'smartphone'
  | 'sparkles'
  | 'square-play'
  | 'sun'
  | 'table'
  | 'tag'
  | 'text-cursor-input'
  | 'ticket'
  | 'trash-2'
  | 'trending-up'
  | 'triangle-alert'
  | 'upload'
  | 'user-cog'
  | 'user-plus'
  | 'user-round'
  | 'users'
  | 'wallet'
  | 'webhook'
  | 'x';

const LUCIDE: Readonly<Record<LucideName, IconComponent>> = {
  activity: Activity,
  'app-window': AppWindow,
  'arrow-down': ArrowDown,
  'arrow-up': ArrowUp,
  'arrow-up-down': ArrowUpDown,
  'badge-percent': BadgePercent,
  bell: Bell,
  bot: Bot,
  brain: Brain,
  'building-2': Building2,
  calendar: Calendar,
  'chart-column': ChartColumn,
  check: Check,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'circle-alert': CircleAlert,
  'circle-check': CircleCheck,
  clock: Clock,
  'columns-3': Columns3,
  compass: Compass,
  component: Component,
  copy: Copy,
  'credit-card': CreditCard,
  download: Download,
  ellipsis: Ellipsis,
  'external-link': ExternalLink,
  eye: Eye,
  file: File,
  'file-text': FileText,
  filter: Filter,
  'flask-conical': FlaskConical,
  gauge: Gauge,
  gift: Gift,
  globe: Globe,
  handshake: Handshake,
  image: Image,
  inbox: Inbox,
  info: Info,
  key: Key,
  'key-round': KeyRound,
  layers: Layers,
  'layout-dashboard': LayoutDashboard,
  'layout-grid': LayoutGrid,
  'layout-template': LayoutTemplate,
  link: Link,
  list: List,
  'list-checks': ListChecks,
  lock: Lock,
  'log-out': LogOut,
  mail: Mail,
  megaphone: Megaphone,
  menu: Menu,
  'message-circle': MessageCircle,
  'message-square-warning': MessageSquareWarning,
  monitor: Monitor,
  moon: Moon,
  'panel-left': PanelLeft,
  'panel-left-close': PanelLeftClose,
  pencil: Pencil,
  play: Play,
  plug: Plug,
  plus: Plus,
  radar: Radar,
  receipt: Receipt,
  'refresh-cw': RefreshCw,
  'scroll-text': ScrollText,
  search: Search,
  send: Send,
  'server-cog': ServerCog,
  settings: Settings,
  shield: Shield,
  'shield-check': ShieldCheck,
  'sliders-horizontal': SlidersHorizontal,
  smartphone: Smartphone,
  sparkles: Sparkles,
  'square-play': SquarePlay,
  sun: Sun,
  table: Table,
  tag: Tag,
  'text-cursor-input': TextCursorInput,
  ticket: Ticket,
  'trash-2': Trash2,
  'trending-up': TrendingUp,
  'triangle-alert': TriangleAlert,
  upload: Upload,
  'user-cog': UserCog,
  'user-plus': UserPlus,
  'user-round': UserRound,
  users: Users,
  wallet: Wallet,
  webhook: Webhook,
  x: X,
};

/** The names of the hand-drawn set before lucide. Each draws the lucide icon it maps to. */
export const ICON_ALIASES = {
  alert: 'triangle-alert',
  card: 'credit-card',
  chevron: 'chevron-right',
  columns: 'columns-3',
  dashboard: 'layout-dashboard',
  flask: 'flask-conical',
  refresh: 'refresh-cw',
} as const satisfies Record<string, LucideName>;

/** An icon name of the console: a registered lucide name, or an old name of `ICON_ALIASES`. */
export type ConsoleIconName = LucideName | keyof typeof ICON_ALIASES;

/** The lucide names of the set, without the aliases. */
export const ICON_NAMES = Object.keys(LUCIDE) as readonly LucideName[];

/** Every icon name, the aliases included, with the lucide icon it draws. */
export const ICONS: Readonly<Record<ConsoleIconName, IconComponent>> = {
  ...LUCIDE,
  ...(Object.fromEntries(Object.entries(ICON_ALIASES).map(([alias, name]) => [alias, LUCIDE[name]])) as Record<keyof typeof ICON_ALIASES, IconComponent>),
};

export function isConsoleIcon(name: unknown): name is ConsoleIconName {
  return typeof name === 'string' && Object.hasOwn(ICONS, name);
}

/** The lucide name that `name` draws: the target of an alias, else the name. */
export function lucideName(name: ConsoleIconName): LucideName {
  return Object.hasOwn(ICON_ALIASES, name) ? ICON_ALIASES[name as keyof typeof ICON_ALIASES] : (name as LucideName);
}

/** Gives `name` back, or throws `console.icon.unknown` for a caller that skips the type check. */
export function checkIcon(name: string, where: string): ConsoleIconName {
  if (isConsoleIcon(name)) return name;
  throw new ConsoleKitError('console.icon.unknown', `${where}: "${name}" is not a console icon. Use a lucide name of ICON_NAMES, such as "layout-dashboard" or "users".`, { icon: name });
}

/** A console icon in `currentColor`. No name gives an empty box of the same size, so the labels stay in line. */
export function Icon({ name, size = 18 }: { name: ConsoleIconName | undefined; size?: number }): ReactNode {
  if (name === undefined) return <svg className="lw-console-icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false" />;
  const Glyph = ICONS[checkIcon(name, 'Icon')];
  return <Glyph className="lw-console-icon" data-icon={lucideName(name)} size={size} strokeWidth={1.8} aria-hidden="true" focusable="false" />;
}
