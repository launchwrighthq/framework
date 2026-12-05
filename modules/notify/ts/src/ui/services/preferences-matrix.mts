// The state of the preference matrix: one row per type, one mode select per channel.
import type { ModeView, NotifyClient, PreferenceCellView } from './client.mts';
import type { NotifyWords } from './rules.mts';
import { ScreenState } from './screen-state.mts';

/** The modes of a select, in the order the view shows them. */
export const MODES: readonly ModeView[] = ['off', 'instant', 'hourly', 'daily'];

export interface PreferencesMatrixProps {
  client: Pick<NotifyClient, 'preferences' | 'setPreference'>;
  words?: NotifyWords;
  /** A label per type. Default: the type name. */
  typeLabel?: (type: string) => string;
}

export interface MatrixView {
  cells: PreferenceCellView[];
}

/** The row types and the column channels, in the order of the cells. */
export function matrixAxes(view: MatrixView): { types: string[]; channels: string[] } {
  return { types: [...new Set(view.cells.map((c) => c.type))], channels: [...new Set(view.cells.map((c) => c.channel))] };
}

export function cellOf(view: MatrixView, type: string, channel: string): PreferenceCellView | undefined {
  return view.cells.find((c) => c.type === type && c.channel === channel);
}

export class PreferencesMatrixState extends ScreenState<MatrixView> {
  constructor(private readonly client: PreferencesMatrixProps['client']) {
    super({ cells: [] });
  }

  async load(): Promise<void> {
    this.update({ cells: await this.client.preferences() });
  }

  async change(type: string, channel: string, mode: ModeView): Promise<void> {
    const cell = await this.client.setPreference(type, channel, mode);
    this.update((s) => ({ cells: s.cells.map((c) => (c.type === type && c.channel === channel ? cell : c)) }));
  }
}
