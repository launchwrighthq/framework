import { Button } from '@launchwrighthq/ui/react';
import type { Control, StoryEntry } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import type { KitLocation } from '../../../services/kit-protocol.mts';
import { KitControls } from './KitControls.tsx';
import type { ActionCall } from './use-kit-messages.mts';

export interface KitPanelProps {
  entry: StoryEntry;
  loc: KitLocation;
  props: Record<string, unknown>;
  /** The calls of this story. */
  actions: readonly ActionCall[];
  onPreset(name: string | undefined): void;
  onProp(key: string, value: unknown): void;
  onClearActions(): void;
}

/** The inspector of a story: the presets, one field per prop, and the log of the callback props. */
export function KitPanel({ entry, loc, props, actions, onPreset, onProp, onClearActions }: KitPanelProps): ReactNode {
  const presets = ['', ...Object.keys(entry.presets)];
  return (
    <aside className="kit-inspector" aria-label="Props panel">
      <section className="kit-inspector__section" aria-label="Presets">
        <div className="kit-inspector__head">
          <h2>Presets</h2>
          <Button size="sm" variant="ghost" onClick={() => onPreset(undefined)}>
            Reset
          </Button>
        </div>
        <div className="kit-presets" role="group" aria-label="Presets">
          {presets.map((name) => (
            <button key={name || 'default'} type="button" className="kit-preset" aria-pressed={(loc.preset ?? '') === name ? 'true' : 'false'} onClick={() => onPreset(name || undefined)}>
              {name || 'default'}
            </button>
          ))}
        </div>
      </section>
      <section className="kit-inspector__section" aria-label="Props">
        <h2>Props</h2>
        <KitControls controls={entry.controls} props={props} onChange={onProp} />
      </section>
      <section className="kit-inspector__section" aria-label="Actions">
        <div className="kit-inspector__head">
          <h2>Actions</h2>
          {actions.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={onClearActions}>
              Clear
            </Button>
          ) : null}
        </div>
        {actions.length === 0 ? (
          <p className="kit-muted">Use the component to see its callbacks here.</p>
        ) : (
          <ol className="kit-log">
            {actions.map((a, i) => (
              <li key={`${i}-${a.name}`}>
                <code>{`${a.name}(${a.args})`}</code>
              </li>
            ))}
          </ol>
        )}
      </section>
    </aside>
  );
}

function typeOf(control: Control): string {
  if (control.type !== undefined) return control.type;
  if (control.kind === 'select' || control.kind === 'multi') return control.options.map((o) => JSON.stringify(o)).join(' | ') + (control.kind === 'multi' ? ' (list)' : '');
  if (control.kind === 'action') return 'function';
  return control.kind;
}

/** Name, type, default and one line for each prop of the story. */
export function PropsTable({ controls }: { controls: Record<string, Control> }): ReactNode {
  return (
    <div className="kit-table-wrap">
      <table className="kit-table">
        <thead>
          <tr>
            <th scope="col">Prop</th>
            <th scope="col">Type</th>
            <th scope="col">Default</th>
            <th scope="col">Description</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(controls).map(([key, control]) => (
            <tr key={key}>
              <td>
                <code className="kit-prop">{key}</code>
              </td>
              <td>
                <code className="kit-type">{typeOf(control)}</code>
              </td>
              <td>
                <code>{control.kind === 'action' ? '' : JSON.stringify(control.default)}</code>
              </td>
              <td>{`${control.sample === true ? 'Of the sample: ' : ''}${control.about ?? ''}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
