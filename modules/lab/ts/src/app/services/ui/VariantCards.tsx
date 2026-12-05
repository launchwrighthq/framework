import type { ReactNode } from 'react';
import type { VariantInfo } from '../types.mts';

export interface VariantCardsProps {
  variants: readonly VariantInfo[];
  current: string;
  onChoose(id: string): void;
}

/** One card per variant with its key and caption. The card of the shown variant is pressed. */
export function VariantCards({ variants, current, onChoose }: VariantCardsProps): ReactNode {
  return (
    <div className="lab-variant-cards" role="group" aria-label="Variant">
      {variants.map((v, i) => (
        <button key={v.id} type="button" className="lab-variant-card" aria-pressed={v.id === current ? 'true' : 'false'} onClick={() => onChoose(v.id)}>
          <span className="lab-variant-card-head">
            <strong>{v.id}</strong>
            {i < 9 ? <kbd>{i + 1}</kbd> : null}
          </span>
          <span className="lab-muted">{v.caption ?? (v.name !== v.id ? v.name : '')}</span>
        </button>
      ))}
      <p className="lab-muted">{`Keys 1 to ${Math.min(variants.length, 9)} or the arrows`}</p>
    </div>
  );
}
