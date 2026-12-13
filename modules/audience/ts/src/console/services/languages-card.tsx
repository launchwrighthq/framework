/** @jsxImportSource react */
// The Languages card: the Interface column and each product column of `audience.languageColumns`,
// with the users who chose a value, the top 4 values and an Others row. "View all" opens every row.
import { BarList, shareLabel } from '@launchwrighthq/console/react';
import { Button, Card } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { countText, languageLabel } from './labels.mts';
import { barRows, LineSkeleton, ListBox, ReadState } from './parts.tsx';
import { useAudienceRead } from './scope.mts';
import type { LanguagesView } from './wire.mts';

const TOP = 4;

/** The rows of a column: the top values and the Others row. */
const ROWS = TOP + 1;

/** One column before the first answer: its subhead, its note line and its rows. */
function PendingColumn(): ReactNode {
  return (
    <div className="lw-audience-columns" data-columns={1}>
      <div className="lw-audience-column">
        <LineSkeleton className="lw-audience-subhead" />
        <LineSkeleton className="lw-audience-note" />
        <ListBox rows={ROWS}>
          <BarList label="Languages" rows={[]} loading loadingRows={ROWS} />
        </ListBox>
      </div>
    </div>
  );
}

function LanguageColumns({ data, all }: { data: LanguagesView | undefined; all: boolean }): ReactNode {
  if (data === undefined) return <PendingColumn />;
  return (
    <div className="lw-audience-columns" data-columns={data.columns.length}>
      {data.columns.map((c) => (
        <section key={c.key} aria-label={c.label} className="lw-audience-column">
          <h3 className="lw-audience-subhead">{c.label}</h3>
          <p className="lw-audience-note">{`Chosen by ${countText(c.chosenBy)} · ${shareLabel(c.total === 0 ? 0 : c.chosenBy / c.total)}`}</p>
          <ListBox rows={ROWS}>
            <BarList label={`${c.label} languages`} rows={barRows(c.rows, languageLabel)} top={TOP} expanded={all} formatValue={countText} />
          </ListBox>
        </section>
      ))}
    </div>
  );
}

export function LanguagesCard(): ReactNode {
  const [all, setAll] = useState(false);
  const read = useAudienceRead<LanguagesView>('/audience/languages');
  const toggle = (
    <Button variant="ghost" size="sm" aria-pressed={all ? 'true' : 'false'} onClick={() => setAll((v) => !v)}>
      {all ? 'Show top' : 'View all'}
    </Button>
  );
  return (
    <Card title="Languages" hint="The language of each live user. Chosen by counts the users who set a value of their own." refreshing={read.refreshing} actions={toggle}>
      <ReadState read={read}>
        {(data) => <LanguageColumns data={data} all={all} />}
      </ReadState>
    </Card>
  );
}
