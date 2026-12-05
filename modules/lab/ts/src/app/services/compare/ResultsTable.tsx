import type { ReactNode } from 'react';
import { formatNumber, formatShare } from '../format.mts';
import type { AnswerKind, AnswerResults, VariantResult } from '../types.mts';

export interface ResultsTableProps {
  kind: AnswerKind;
  /** The rows in order: variant ids, or labels for `label`. */
  keys: readonly string[];
  results: AnswerResults;
}

const HEADS: Record<AnswerKind, string> = { choice: 'Chosen', pair: 'Win rate, a tie is half', label: 'Share', rating: 'Mean of 1 to 5' };

function main(kind: AnswerKind, r: VariantResult | undefined): string {
  if (!r) return '-';
  if (kind === 'pair') return formatShare(r.winRate);
  if (kind === 'label') return formatShare(r.share);
  if (kind === 'rating') return formatNumber(r.mean);
  return formatNumber(r.count ?? 0);
}

function interval(r: VariantResult | undefined): string {
  return r?.low !== undefined && r.high !== undefined ? `${formatShare(r.low)} to ${formatShare(r.high)}` : '-';
}

/** The answers per variant, with the 95 % interval where the kind has one, and each pair difference. */
export function ResultsTable({ kind, keys, results }: ResultsTableProps): ReactNode {
  const withInterval = kind === 'pair' || kind === 'label';
  return (
    <div className="lab-results">
      <table className="lab-table">
        <thead>
          <tr>
            <th scope="col">{kind === 'label' ? 'Label' : 'Variant'}</th>
            <th scope="col">{HEADS[kind]}</th>
            {withInterval ? <th scope="col">95 % interval</th> : null}
            {kind === 'choice' ? null : <th scope="col">Answers</th>}
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => {
            const r = (kind === 'label' ? results.perLabel : results.perVariant)?.[key];
            return (
              <tr key={key}>
                <th scope="row">{key}</th>
                <td className="lab-num">{main(kind, r)}</td>
                {withInterval ? <td>{interval(r)}</td> : null}
                {kind === 'choice' ? null : <td className="lab-num">{formatNumber(r?.count ?? 0)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      {(results.pairs ?? []).map((p) => (
        <p key={`${p.a}:${p.b}`} className="lab-muted">
          {`${p.b} against ${p.a}: ${p.value >= 0 ? '+' : ''}${p.value.toFixed(2)}, interval ${p.low.toFixed(2)} to ${p.high.toFixed(2)} (Newcombe).`}
        </p>
      ))}
      <p className="lab-muted">{`${results.people} people answered.`}</p>
    </div>
  );
}
