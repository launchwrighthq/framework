// Reads the key and meaning cells of the "Config" table of a module README.

function tableCells(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
}

function configSection(lines: string[]): string[] {
  const start = lines.findIndex((line) => /^##\s+Config/.test(line));
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##\s/.test(line));
  return end < 0 ? rest : rest.slice(0, end);
}

function keyTableRows(section: string[]): string[][] {
  const header = section.findIndex((line) => line.startsWith('|') && tableCells(line)[0] === 'Key');
  if (header < 0) return [];
  const rows: string[][] = [];
  for (const line of section.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    rows.push(tableCells(line));
  }
  return rows;
}

function dotBrackets(path: string): string {
  return path.replace(/\[\s*(['"])([^'"]+)\1\s*\]/g, '.$2');
}

function continuePath(previous: string | undefined, path: string): string {
  if (!path.startsWith('.') || previous === undefined) return path;
  const parent = previous.split('.').slice(0, -1);
  return [...parent, path.slice(1)].join('.');
}

function cellPaths(cell: string): string[] {
  const paths: string[] = [];
  for (const match of cell.matchAll(/`([^`]+)`/g)) {
    paths.push(continuePath(paths[paths.length - 1], dotBrackets((match[1] ?? '').trim())));
  }
  return paths;
}

export function readmeMeanings(readme: string): { meanings: Map<string, string>; unread: string[] } {
  const meanings = new Map<string, string>();
  const unread: string[] = [];
  for (const cells of keyTableRows(configSection(readme.split('\n')))) {
    const paths = cellPaths(cells[0] ?? '');
    if (paths.length === 0) unread.push(cells[0] ?? '');
    for (const path of paths) meanings.set(path, cells[cells.length - 1] ?? '');
  }
  return { meanings, unread };
}
