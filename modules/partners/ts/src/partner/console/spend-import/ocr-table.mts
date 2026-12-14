// A table rebuilt from OCR word boxes: words into lines by their vertical centre, each line into
// phrases, and the lines into columns by the empty x ranges that most lines share.

export interface OcrWord {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

interface Range {
  from: number;
  to: number;
}

interface Phrase extends Range {
  words: OcrWord[];
}

/** A gap that is free in this share of the lines splits two columns, so a title across it merges nothing. */
const GAP_SHARE = 0.75;

const centreY = (word: OcrWord): number => (word.bbox.y0 + word.bbox.y1) / 2;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function groupLines(words: OcrWord[], tolerance: number): OcrWord[][] {
  const lines: { y: number; words: OcrWord[] }[] = [];
  for (const word of [...words].sort((a, b) => centreY(a) - centreY(b))) {
    const line = lines.at(-1);
    if (line !== undefined && Math.abs(centreY(word) - line.y) <= tolerance) {
      line.words.push(word);
      line.y = line.words.reduce((sum, one) => sum + centreY(one), 0) / line.words.length;
    } else lines.push({ y: centreY(word), words: [word] });
  }
  return lines.map((line) => line.words.sort((a, b) => a.bbox.x0 - b.bbox.x0));
}

/** The words of a line joined where less than `minGap` separates them, so "Amount spent" stays one cell. */
function phrasesOf(line: OcrWord[], minGap: number): Phrase[] {
  const phrases: Phrase[] = [];
  for (const word of line) {
    const last = phrases.at(-1);
    if (last !== undefined && word.bbox.x0 - last.to < minGap) {
      last.to = Math.max(last.to, word.bbox.x1);
      last.words.push(word);
    } else phrases.push({ from: word.bbox.x0, to: word.bbox.x1, words: [word] });
  }
  return phrases;
}

/**
 * The x ranges covered in more than a quarter of the table lines, two closer than `minGap` merged.
 * A line of one phrase (a title) is no table line. With no line of two phrases, every line counts.
 */
function columnRanges(lines: Phrase[][], minGap: number): Range[] {
  const table = lines.filter((line) => line.length > 1);
  const counted = table.length > 0 ? table : lines;
  const allowed = Math.floor(counted.length * (1 - GAP_SHARE));
  const edges = new Map<number, number>();
  for (const phrase of counted.flat()) {
    edges.set(phrase.from, (edges.get(phrase.from) ?? 0) + 1);
    edges.set(phrase.to, (edges.get(phrase.to) ?? 0) - 1);
  }
  const columns: Range[] = [];
  let depth = 0;
  let start: number | null = null;
  for (const x of [...edges.keys()].sort((a, b) => a - b)) {
    depth += edges.get(x) ?? 0;
    if (depth > allowed && start === null) start = x;
    else if (depth <= allowed && start !== null) {
      const last = columns.at(-1);
      if (last !== undefined && start - last.to < minGap) last.to = x;
      else columns.push({ from: start, to: x });
      start = null;
    }
  }
  return columns;
}

/** The column that the phrase overlaps most, else the column nearest to its centre. */
function columnOf(columns: Range[], phrase: Range): number {
  const overlaps = columns.map((column) => Math.min(column.to, phrase.to) - Math.max(column.from, phrase.from));
  const most = Math.max(...overlaps);
  if (most > 0) return overlaps.indexOf(most);
  const x = (phrase.from + phrase.to) / 2;
  const distances = columns.map((column) => Math.max(column.from - x, x - column.to, 0));
  return distances.indexOf(Math.min(...distances));
}

/** The text of a cell is its words joined by a space. Its confidence is that of its lowest word, 0 when empty. */
export function tableFromWords(words: OcrWord[]): { cells: string[][]; confidence: number[][] } {
  const height = median(words.map((word) => word.bbox.y1 - word.bbox.y0));
  const lines = groupLines(words, height / 2).map((line) => phrasesOf(line, height));
  const columns = columnRanges(lines, height);
  const cells: string[][] = [];
  const confidence: number[][] = [];
  for (const line of lines) {
    const texts: string[][] = columns.map(() => []);
    const lowest = columns.map(() => Infinity);
    for (const phrase of line) {
      const column = columnOf(columns, phrase);
      for (const word of phrase.words) {
        texts[column]?.push(word.text);
        lowest[column] = Math.min(lowest[column] ?? Infinity, word.confidence);
      }
    }
    cells.push(texts.map((parts) => parts.join(' ')));
    confidence.push(lowest.map((value) => (value === Infinity ? 0 : value)));
  }
  return { cells, confidence };
}
