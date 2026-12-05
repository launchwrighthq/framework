import { Alert, ReasonDialog } from '@launchwrighthq/ui/react';
import { messageOf } from '@launchwrighthq/kernel/errors';
import { type ReactNode, useState } from 'react';
import { AnswerPanel } from '../answers/AnswerPanel.tsx';
import { useAnswers } from '../answers/use-answers.mts';
import { useLab } from '../context.mts';
import { extensionApi } from '../extend/extension-api.mts';
import { ExtensionSlot } from '../extend/ExtensionSlot.tsx';
import { useExtension } from '../extend/use-extension.mts';
import type { ExperimentDetail } from '../types.mts';
import { openCase } from '../views/model-cases.mts';
import { TypeView } from '../views/TypeView.tsx';
import { useRun } from '../views/use-run.mts';
import { ExperimentHeader } from './ExperimentHeader.tsx';
import { PickDialog } from './PickDialog.tsx';
import { ViewRegion } from './ViewRegion.tsx';

export interface ExperimentBodyProps {
  detail: ExperimentDetail;
  /** Reads the experiment again after a pick or a drop. */
  reload(): void;
}

/** The header, the view region with the extension slots, the answer panel, and the Pick and Drop dialogs. */
export function ExperimentBody({ detail, reload }: ExperimentBodyProps): ReactNode {
  const { api, location, person, refreshList } = useLab();
  const e = detail.experiment;
  const run = useRun(detail);
  const answers = useAnswers(e.slug, Boolean(e.ask));
  const extension = useExtension(detail.extendUrl);
  const [dialog, setDialog] = useState<'pick' | 'drop' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const lab = extensionApi({ api, detail, query: location.query, run: run.loaded.data ?? null, person, send: answers.send });
  const toolbar = <ExtensionSlot slot="toolbar" extension={extension} lab={lab} />;
  const item = e.type === 'model' ? (openCase(run.loaded.data, location.query)?.id ?? null) : 'main';
  const closed = (): void => {
    setDialog(null);
    reload();
    refreshList();
  };
  const pick = async (variants: string[], note: string | undefined): Promise<void> => {
    await api.pick(e.slug, variants, note);
    closed();
  };
  const drop = async (reason: string): Promise<void> => {
    setFailure(null);
    try {
      await api.drop(e.slug, reason);
      closed();
    } catch (err) {
      setDialog(null);
      setFailure(`Drop failed: ${messageOf(err)}`);
    }
  };

  return (
    <div className="lab-screen">
      <ExperimentHeader detail={detail} onPick={() => setDialog('pick')} onDrop={() => setDialog('drop')} />
      {failure ? <Alert tone="error">{failure}</Alert> : null}
      <div className="lab-body">
        <ViewRegion detail={detail} extension={extension} lab={lab} view={<TypeView detail={detail} run={run} answers={answers} toolbar={toolbar} />} />
        {e.ask && e.type !== 'review' ? <AnswerPanel experiment={e} answers={answers} item={item} /> : null}
      </div>
      <PickDialog open={dialog === 'pick'} onClose={() => setDialog(null)} variants={e.variants} results={answers.data?.results ?? null} onPick={pick} />
      <ReasonDialog
        open={dialog === 'drop'}
        onClose={() => setDialog(null)}
        title={`Drop ${e.slug}`}
        description="The experiment stays in lab/ with its reason."
        reasonLabel="Why the experiment stops"
        confirmLabel="Drop"
        danger
        onConfirm={drop}
      />
    </div>
  );
}
