import { Badge } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { formatNumber, formatUsd } from '../format.mts';
import type { CaseOutput } from '../types.mts';
import { OutputBody } from './OutputBody.tsx';

export interface CompareOutputsProps {
  variants: readonly string[];
  outputs: Readonly<Record<string, CaseOutput>>;
  /** The URL of an output file named by a relative path. */
  fileUrl(path: string): string;
}

function scoreText(out: CaseOutput): string {
  const score = out.score === undefined || out.score === null ? '' : formatNumber(out.score);
  const verdict = out.passed === undefined || out.passed === null ? '' : out.passed ? 'pass' : 'fail';
  return [score, verdict].filter((part) => part !== '').join(' ');
}

function costText(out: CaseOutput): string {
  const time = out.latencyMs === undefined ? '' : `${formatNumber(out.latencyMs)} ms`;
  const usd = out.usd === undefined || out.usd === null ? '' : formatUsd(out.usd);
  return [time, usd].filter((part) => part !== '').join('   ');
}

/** The output of each variant side by side, with its score, the judge's reason, the time and the price. */
export function CompareOutputs({ variants, outputs, fileUrl }: CompareOutputsProps): ReactNode {
  return (
    <div className="lab-side-by-side">
      {variants.map((v) => {
        const out = outputs[v];
        const score = out ? scoreText(out) : '';
        return (
          <section key={v} className="lab-output">
            <h3>
              {v}
              {score ? <Badge tone={out?.passed === false ? 'error' : 'success'}>{score}</Badge> : null}
            </h3>
            <OutputBody variant={v} out={out} fileUrl={fileUrl} />
            {out?.why ? (
              <div className="lab-why">
                <h4>Judge</h4>
                <p>{out.why}</p>
              </div>
            ) : null}
            {out ? <p className="lab-muted">{costText(out)}</p> : null}
          </section>
        );
      })}
    </div>
  );
}
