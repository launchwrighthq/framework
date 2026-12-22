// The people that the server search of the searchable select story answers with, in both kits.
import { systemClock } from '@launchwrighthq/kernel/clock';
import type { OptionPage, OptionSearch } from '../../services/machines/option-source.mts';

export interface SamplePerson {
  value: string;
  label: string;
  note: string;
}

const FIRST = ['Ada', 'Bruno', 'Chloe', 'Dario', 'Elena', 'Felix', 'Greta', 'Hugo'];
const LAST = ['Keller', 'Lindt', 'Moser', 'Novak', 'Ortiz'];
const PAGE = 12;
const ANSWER_MS = 600;

const PEOPLE: SamplePerson[] = LAST.flatMap((last) =>
  FIRST.map((first) => {
    const value = `${first}.${last}`.toLowerCase();
    return { value, label: `${first} ${last}`, note: `${value}@example.com` };
  }),
);

async function answer(query: string, from: number, signal: AbortSignal): Promise<SamplePerson[]> {
  await systemClock.sleep(ANSWER_MS, signal);
  const word = query.trim().toLowerCase();
  return PEOPLE.filter((person) => person.label.toLowerCase().includes(word)).slice(from, from + PAGE);
}

export const searchPeople: OptionSearch<SamplePerson> = (query, signal) => answer(query, 0, signal);
export const nextPeople: OptionPage<SamplePerson> = answer;
