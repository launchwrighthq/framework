// The text of a QA report before `lw qa report update` writes its generated parts.

export interface QaReportText {
  title: string;
  /** `YYYY-MM-DD`. */
  date: string;
  source: { field: 'Range' | 'Spec' | 'Issues'; value: string };
  /** The lines of section 1. */
  covered: string[];
  /** The lines of section 2. */
  claims: string[];
  /** The lines of section 4. */
  findings?: string[];
  /** The lines of section 6. */
  retest: string[];
}

export function qaReportText(r: QaReportText): string {
  const sections: Array<[string, string[]]> = [
    ['1 What this run covered', r.covered],
    ['2 What the code claims', r.claims],
    ['3 What was seen', []],
    ['4 Findings', r.findings ?? []],
    ['5 Not covered', []],
    ['6 How to retest', r.retest],
  ];
  const header = [`# QA: ${r.title}`, '', `Date: ${r.date}`, 'Status: planned', `${r.source.field}: ${r.source.value}`, 'Legs: none ran', 'Coverage: 0 row legs', ''];
  return [...header, ...sections.flatMap(([title, body]) => [`## ${title}`, '', ...(body.length > 0 ? [...body, ''] : [])])].join('\n');
}
